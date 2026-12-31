import path from "node:path";
import ts from "typescript";
import type {
  AnalysisError,
  FileParseResult,
  ImportKind,
  ParsedImport,
} from "../types/dependency";

export const SUPPORTED_EXTENSIONS = [
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
] as const;

const SUPPORTED_EXTENSION_SET = new Set<string>(SUPPORTED_EXTENSIONS);

const SCRIPT_KIND_BY_EXTENSION: Record<string, ts.ScriptKind> = {
  ".ts": ts.ScriptKind.TS,
  ".mts": ts.ScriptKind.TS,
  ".cts": ts.ScriptKind.TS,
  ".tsx": ts.ScriptKind.TSX,
  ".js": ts.ScriptKind.JS,
  ".mjs": ts.ScriptKind.JS,
  ".cjs": ts.ScriptKind.JS,
  ".jsx": ts.ScriptKind.JSX,
};

interface SourceFileWithDiagnostics extends ts.SourceFile {
  parseDiagnostics?: ts.DiagnosticWithLocation[];
}

export function isSupportedSourceFile(filePath: string): boolean {
  if (filePath.endsWith(".d.ts") || filePath.endsWith(".d.mts") || filePath.endsWith(".d.cts")) {
    return false;
  }
  const ext = path.extname(filePath).toLowerCase();
  return SUPPORTED_EXTENSION_SET.has(ext);
}

function getScriptKind(filePath: string): ts.ScriptKind {
  const ext = path.extname(filePath).toLowerCase();
  return SCRIPT_KIND_BY_EXTENSION[ext] ?? ts.ScriptKind.TS;
}

function getLocation(sourceFile: ts.SourceFile, node: ts.Node): { line: number; column: number } {
  const pos = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
  return { line: pos.line + 1, column: pos.character + 1 };
}

function getStaticStringValue(expr: ts.Expression): string | null {
  if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
    return expr.text;
  }
  return null;
}

function isExportDeclarationTypeOnly(node: ts.ExportDeclaration): boolean {
  if (node.isTypeOnly) {
    return true;
  }
  if (
    node.exportClause &&
    ts.isNamedExports(node.exportClause) &&
    node.exportClause.elements.length > 0 &&
    node.exportClause.elements.every((el) => el.isTypeOnly)
  ) {
    return true;
  }
  return false;
}

function isImportDeclarationTypeOnly(node: ts.ImportDeclaration): boolean {
  const clause = node.importClause;
  if (!clause) {
    return false;
  }
  if (clause.isTypeOnly) {
    return true;
  }
  if (
    !clause.name &&
    clause.namedBindings &&
    ts.isNamedImports(clause.namedBindings) &&
    clause.namedBindings.elements.length > 0 &&
    clause.namedBindings.elements.every((el) => el.isTypeOnly)
  ) {
    return true;
  }
  return false;
}

export function parseSourceImports(
  sourceText: string,
  filePath: string,
): FileParseResult {
  const imports: ParsedImport[] = [];
  const diagnostics: AnalysisError[] = [];

  const sourceFile = ts.createSourceFile(
    filePath,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    getScriptKind(filePath),
  ) as SourceFileWithDiagnostics;

  if (Array.isArray(sourceFile.parseDiagnostics)) {
    for (const diagnostic of sourceFile.parseDiagnostics) {
      const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n");
      const loc = sourceFile.getLineAndCharacterOfPosition(diagnostic.start);
      diagnostics.push({
        filePath,
        stage: "parse",
        message: `Syntax error at line ${loc.line + 1}, col ${loc.character + 1}: ${message}`,
      });
    }
  }

  const recordImport = (
    specifier: string,
    kind: ImportKind,
    isTypeOnly: boolean,
    node: ts.Node,
  ): void => {
    const { line, column } = getLocation(sourceFile, node);
    imports.push({ specifier, kind, isTypeOnly, line, column });
  };

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      recordImport(
        node.moduleSpecifier.text,
        "import",
        isImportDeclarationTypeOnly(node),
        node.moduleSpecifier,
      );
      return;
    }

    if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      recordImport(
        node.moduleSpecifier.text,
        "export-from",
        isExportDeclarationTypeOnly(node),
        node.moduleSpecifier,
      );
      return;
    }

    if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      ts.isStringLiteral(node.moduleReference.expression)
    ) {
      recordImport(
        node.moduleReference.expression.text,
        "require",
        node.isTypeOnly,
        node.moduleReference.expression,
      );
      return;
    }

    if (ts.isCallExpression(node) && node.arguments.length >= 1) {
      const firstArg = node.arguments[0];
      const specifier = getStaticStringValue(firstArg);

      if (specifier !== null) {
        if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
          recordImport(specifier, "dynamic-import", false, firstArg);
        } else if (
          ts.isIdentifier(node.expression) &&
          node.expression.text === "require" &&
          node.arguments.length === 1
        ) {
          recordImport(specifier, "require", false, firstArg);
        }
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(sourceFile);

  return { filePath, imports, diagnostics };
}
