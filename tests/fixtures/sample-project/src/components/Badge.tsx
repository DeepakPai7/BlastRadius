import type { User } from "../types/models";

interface BadgeProps {
  user: User;
}

export function Badge({ user }: BadgeProps) {
  return <span>{user.name}</span>;
}
