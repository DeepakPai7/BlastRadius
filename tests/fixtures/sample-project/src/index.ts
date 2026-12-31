import path from "node:path";
import { loginUser } from "./services";
import { formatLog } from "./utils/logger";

export async function runSample(root: string): Promise<string> {
  const config = await import("./utils/config.mjs");
  const token = loginUser("u1");
  return formatLog(path.basename(root), `${config.DEFAULT_CONFIG.env}:${token}`);
}
