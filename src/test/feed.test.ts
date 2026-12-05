import { describe, expect, it } from "vitest";
import { filterPosts, type FeedPost } from "@/mesh/feed";

const post = (id: string, category: string, body: string): FeedPost => ({ id, author_id: "a", category, body, hidden: false, created_at: "", likes: 0, liked: false, commentCount: 0 });
const posts = [post("1", "water", "No water since morning"), post("2", "buy_sell", "Selling a fridge")];

describe("feed filters", () => {
  it("filters by category", () => expect(filterPosts(posts, "water", "").map((p) => p.id)).toEqual(["1"]));
  it("searches post text", () => expect(filterPosts(posts, "all", "fridge").map((p) => p.id)).toEqual(["2"]));
  it("all shows everything", () => expect(filterPosts(posts, "all", "")).toHaveLength(2));
});
