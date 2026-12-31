import { createSession } from "./authService";
import { formatLog } from "../utils/logger";
import type { User } from "../types/models";

export function getUserById(id: string): User {
  formatLog("userService", `loading ${id}`);
  return { id, name: "Sample User" };
}

export function loginUser(id: string): string {
  return createSession(id).token;
}
