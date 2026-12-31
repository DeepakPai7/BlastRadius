import { getUserById } from "./userService";
import type { Session } from "../types/models";

export function createSession(userId: string): Session {
  const user = getUserById(userId);
  return {
    token: `tok_${user.id}`,
    userId: user.id,
  };
}
