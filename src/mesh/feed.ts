export const CATEGORIES = [
  { id: "community", label: "Community" },
  { id: "news", label: "News" },
  { id: "buy_sell", label: "Buy & sell" },
  { id: "services", label: "Services" },
  { id: "help", label: "Help" },
  { id: "events", label: "Events" },
  { id: "business", label: "Business" },
  { id: "electricity", label: "Electricity" },
  { id: "water", label: "Water" },
  { id: "traffic", label: "Traffic" },
  { id: "flood", label: "Flood" },
  { id: "road", label: "Road issue" },
] as const;

/** Structured post intents. The category still drives the feed filters. */
export const POST_TYPES = [
  { id: "announce", label: "Announcement" },
  { id: "discuss", label: "Discussion" },
  { id: "buy", label: "I want to buy" },
  { id: "sell", label: "I want to sell" },
  { id: "service", label: "I do (service)" },
  { id: "have", label: "I have" },
  { id: "need_help", label: "I need help" },
  { id: "can_help", label: "I can help" },
] as const;

/** Availability of a structured post: sale, request or report. */
export const POST_STATUSES = [
  { id: "open", label: "Open" },
  { id: "available", label: "Available" },
  { id: "sold", label: "Sold" },
  { id: "fulfilled", label: "Fulfilled" },
  { id: "resolved", label: "Resolved" },
  { id: "closed", label: "Closed" },
] as const;

export type FeedPost = {
  id: string; author_id: string; category: string; body: string; hidden: boolean;
  created_at: string; likes: number; liked: boolean; commentCount: number;
};

/* Free-text categories are stored as typed, so an unknown id is its own label. */
export const categoryLabel = (id: string) =>
  CATEGORIES.find((c) => c.id === id)?.label ?? (id ? id.charAt(0).toUpperCase() + id.slice(1) : "Community");
export const postTypeLabel = (id: string) => POST_TYPES.find((t) => t.id === id)?.label ?? "";
export const statusLabel = (id: string) => POST_STATUSES.find((s) => s.id === id)?.label ?? "Open";

export function filterPosts(posts: FeedPost[], filter: string, search: string) {
  const q = search.trim().toLowerCase();
  return posts.filter((p) => (filter === "all" || p.category === filter) && (!q || `${p.body} ${categoryLabel(p.category)}`.toLowerCase().includes(q)));
}
