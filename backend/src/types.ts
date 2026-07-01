export type Category = "inbox" | "now" | "next" | "waiting" | "done";

export const CATEGORIES: Category[] = [
  "inbox",
  "now",
  "next",
  "waiting",
  "done",
];

export function isCategory(v: unknown): v is Category {
  return typeof v === "string" && (CATEGORIES as string[]).includes(v);
}

export interface Board {
  id: string;
  name: string;
  created_at: number;
}

export interface Item {
  id: string;
  board_id: string;
  title: string;
  notes: string;
  category: Category;
  position: number;
  created_at: number;
  updated_at: number;
}

export interface Todo {
  id: string;
  item_id: string;
  text: string;
  done: boolean;
  position: number;
  created_at: number;
  updated_at: number;
}

export interface ItemWithTodos extends Item {
  todos: Todo[];
}

export interface Env {
  DB: D1Database;
  ADMIN_TOKEN: string;
}
