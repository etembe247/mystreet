import { db } from "@/integrations/supabase/db";
import { supabase } from "@/integrations/supabase/client";
import { PLACE_CATEGORIES, placeLabel } from "@/mesh/map";
import { $, esc, money, openModal, shareLink, timeAgo, toast, confirmAction, download } from "@/mesh/ui";
import { mediaUrls, uploadMedia } from "@/mesh/storage";
import { startBusinessVerification } from "./verification";

type Business = {
  id: string;
  owner_id: string;
  name: string;
  category: string;
  description: string;
  phone: string;
  email: string;
  address_label: string;
  latitude: number | null;
  longitude: number | null;
  hours: string;
  logo_path: string | null;
  cover_path: string | null;
  currency: string;
  is_listed: boolean;
  catalogue_published: boolean;
  verification_status: string;
  verified_at: string | null;
};

type Product = {
  id: string;
  business_id: string;
  name: string;
  sku: string;
  barcode: string;
  category: string;
  description: string;
  price: number;
  cost_price: number | null;
  discount: number;
  stock: number;
  low_stock_threshold: number;
  variants: string;
  image_path: string | null;
  published: boolean;
};

type Sale = {
  id: string;
  receipt_number: string;
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
  paid: number;
  change_due: number;
  payment_method: string;
  customer_name: string;
  customer_phone: string;
  created_at: string;
};

type SaleItem = { id: string; sale_id: string; name: string; quantity: number; unit_price: number; line_total: number };
type Invoice = {
  id: string;
  number: string;
  customer_name: string;
  customer_phone: string;
  customer_note: string;
  subtotal: number;
  discount: number;
  tax_rate: number;
  tax_amount: number;
  total: number;
  status: string;
  note: string;
  due_date: string | null;
  created_at: string;
};
type InvoiceItem = { id: string; invoice_id: string; description: string; quantity: number; unit_price: number; line_total: number };
type Movement = { id: string; delta: number; reason: string; note: string; created_at: string };
type Contact = { id: string; business_id: string; kind: string; name: string; phone: string; email: string; note: string; created_at: string };
type PriceChange = { id: string; old_price: number | null; new_price: number; changed_at: string };

type Tab = "overview" | "products" | "stock" | "sell" | "invoices" | "receipts" | "contacts" | "catalogue" | "reports" | "settings" | "invoice-edit";

const TABS: { id: Tab; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "products", label: "Products" },
  { id: "stock", label: "Stock" },
  { id: "sell", label: "Sell" },
  { id: "invoices", label: "Invoices" },
  { id: "receipts", label: "Receipts" },
  { id: "contacts", label: "Contacts" },
  { id: "catalogue", label: "Catalogue" },
  { id: "reports", label: "Reports" },
  { id: "settings", label: "Settings" },
];

type CartLine = { key: string; product_id: string | null; name: string; quantity: number; unit_price: number };

const state: {
  business: Business | null;
  tab: Tab;
  products: Product[];
  sales: Sale[];
  saleItems: SaleItem[];
  invoices: Invoice[];
  invoiceItems: InvoiceItem[];
  movements: Movement[];
  contacts: Contact[];
  contactKind: "all" | "customer" | "supplier" | "staff";
  cart: CartLine[];
  search: string;
  period: "today" | "7" | "30" | "all";
  draft: { invoice: Partial<Invoice> & { id?: string }; items: { description: string; quantity: number; unit_price: number }[] } | null;
  scanning: boolean;
  scannerStop: (() => void) | null;
} = {
  business: null,
  tab: "overview",
  products: [],
  sales: [],
  saleItems: [],
  invoices: [],
  invoiceItems: [],
  movements: [],
  contacts: [],
  contactKind: "all",
  cart: [],
  search: "",
  period: "30",
  draft: null,
  scanning: false,
  scannerStop: null,
};

const currency = () => state.business?.currency ?? "NGN";
const price = (value: number) => money(Number(value), currency());

const badgeFor = (status: string) => {
  const map: Record<string, { label: string; tone: string }> = {
    verified: { label: "Verified", tone: "ok" },
    pending: { label: "In review", tone: "warn" },
    rejected: { label: "Not verified", tone: "bad" },
    unverified: { label: "Not verified", tone: "" },
  };
  const entry = map[status] ?? { label: status, tone: "" };
  return `<span class="biz-badge ${entry.tone}">${esc(entry.label)}</span>`;
};

const statusBadge = (status: string) =>
  `<span class="biz-badge ${status === "paid" ? "ok" : status === "void" ? "bad" : status === "sent" ? "warn" : ""}">${esc(status)}</span>`;

/* ------------------------------------------------------------------ */
/* Data                                                                */
/* ------------------------------------------------------------------ */
async function loadBusiness() {
  const { data: session } = await supabase.auth.getUser();
  if (!session.user) return null;
  const { data, error } = await db.from("businesses").select("*").eq("owner_id", session.user.id).maybeSingle();
  if (error) {
    toast("Business records are unavailable. Apply the database migration first.");
    return null;
  }
  state.business = (data as Business | null) ?? null;
  return state.business;
}

async function loadAll() {
  const business = state.business;
  if (!business) return;
  const [products, sales, invoices] = await Promise.all([
    db.from("business_products").select("*").eq("business_id", business.id).order("name"),
    db.from("sales").select("*").eq("business_id", business.id).order("created_at", { ascending: false }).limit(200),
    db.from("invoices").select("*").eq("business_id", business.id).order("created_at", { ascending: false }).limit(100),
  ]);
  state.products = (products.data ?? []) as Product[];
  state.sales = (sales.data ?? []) as Sale[];
  state.invoices = (invoices.data ?? []) as Invoice[];
  const saleIds = state.sales.map((sale) => sale.id);
  state.saleItems = saleIds.length
    ? (((await db.from("sale_items").select("*").in("sale_id", saleIds)).data ?? []) as SaleItem[])
    : [];
  const invoiceIds = state.invoices.map((invoice) => invoice.id);
  state.invoiceItems = invoiceIds.length
    ? (((await db.from("invoice_items").select("*").in("invoice_id", invoiceIds)).data ?? []) as InvoiceItem[])
    : [];
  state.movements = (((await db.from("inventory_movements").select("id,delta,reason,note,created_at").eq("business_id", business.id).order("created_at", { ascending: false }).limit(60)).data ?? []) as Movement[]);
  state.contacts = (((await db.from("business_contacts").select("*").eq("business_id", business.id).order("name")).data ?? []) as Contact[]);
}

/* ------------------------------------------------------------------ */
/* Shell                                                               */
/* ------------------------------------------------------------------ */
export function closeBusiness() {
  state.scannerStop?.();
  state.scannerStop = null;
  state.scanning = false;
  $("businessScreen")?.classList.add("hidden");
}

export async function openBusiness() {
  const business = state.business ?? (await loadBusiness());
  $("businessScreen")?.classList.remove("hidden");
  if (!business) return renderNoBusiness();
  await loadAll();
  state.tab = state.tab === "invoice-edit" ? "invoices" : state.tab;
  render();
}

function renderNoBusiness() {
  const body = $("businessBody");
  $("businessTitle").textContent = "My Business";
  $("businessSubtitle").textContent = "Your private shop workspace";
  $("businessTabs").innerHTML = "";
  body.innerHTML = `
    <div class="id-card">
      <div class="id-card-icon"><svg viewBox="0 0 24 24"><path d="M4 9h16l-1.5-4h-13L4 9Z"/><path d="M5 9v10h14V9"/><path d="M9 19v-5h6v5"/></svg></div>
      <h3>Open your business toolkit</h3>
      <p>Products, stock, the scanner, point of sale, invoices, receipts, catalogues and reports. Only you can see these records.</p>
      <button class="button-primary full-width" id="createBusinessButton" type="button">Create my business</button>
    </div>
    <p class="biz-note">A verified business can also publish a map listing and a public catalogue. Verification never makes your stock, invoices or receipts public.</p>`;
  $("createBusinessButton").onclick = () => showBusinessForm();
}

function render() {
  const business = state.business;
  if (!business) return renderNoBusiness();
  $("businessTitle").textContent = business.name;
  $("businessSubtitle").textContent = `${placeLabel(business.category)} · ${business.is_listed ? "On the map" : "Not on the map"}`;
  $("businessTabs").innerHTML = TABS.map(
    (tab) => `<button type="button" class="workspace-tab ${state.tab === tab.id || (tab.id === "invoices" && state.tab === "invoice-edit") ? "selected" : ""}" data-biz-tab="${tab.id}">${tab.label}</button>`,
  ).join("");
  $("businessTabs").querySelectorAll<HTMLElement>("[data-biz-tab]").forEach((button) => {
    button.onclick = () => {
      state.tab = button.dataset["bizTab"] as Tab;
      state.scannerStop?.();
      state.scannerStop = null;
      state.scanning = false;
      render();
    };
  });
  const body = $("businessBody");
  const renderers: Record<Tab, () => string> = {
    overview: renderOverview,
    products: renderProducts,
    stock: renderStock,
    sell: renderSell,
    invoices: renderInvoices,
    receipts: renderReceipts,
    contacts: renderContacts,
    catalogue: renderCatalogue,
    reports: renderReports,
    settings: renderSettings,
    "invoice-edit": renderInvoiceEditor,
  };
  body.innerHTML = renderers[state.tab]();
  wire();
  body.scrollTop = 0;
}

/* ------------------------------------------------------------------ */
/* Overview                                                            */
/* ------------------------------------------------------------------ */
function renderOverview() {
  const business = state.business!;
  const today = new Date().toDateString();
  const todaySales = state.sales.filter((sale) => new Date(sale.created_at).toDateString() === today);
  const revenue = todaySales.reduce((sum, sale) => sum + Number(sale.total), 0);
  const lowStock = state.products.filter((product) => product.stock <= product.low_stock_threshold);
  const stockValue = state.products.reduce((sum, product) => sum + product.stock * Number(product.cost_price ?? product.price), 0);
  return `
    <div class="biz-stats">
      <div class="biz-stat"><span>TODAY</span><strong>${price(revenue)}</strong><small>${todaySales.length} ${todaySales.length === 1 ? "sale" : "sales"}</small></div>
      <div class="biz-stat"><span>STOCK VALUE</span><strong>${price(stockValue)}</strong><small>${state.products.length} products</small></div>
      <div class="biz-stat"><span>LOW STOCK</span><strong>${lowStock.length}</strong><small>${lowStock.length ? "Needs attention" : "All good"}</small></div>
      <div class="biz-stat"><span>VERIFICATION</span><strong style="font-size:12px">${badgeFor(business.verification_status)}</strong><small>${business.verification_status === "verified" ? "Listing allowed" : "Map listing needs verification"}</small></div>
    </div>
    <div class="settings-card">
      <div class="settings-title">Quick actions</div>
      <div class="biz-toolbar">
        <button type="button" class="button-primary" data-biz-go="sell">New sale</button>
        <button type="button" class="button-secondary" data-biz-go="products">Add product</button>
        <button type="button" class="button-secondary" data-biz-go="invoices">New invoice</button>
      </div>
      <div class="biz-toolbar">
        <button type="button" class="button-secondary" id="overviewScan">Scan a barcode</button>
        <button type="button" class="button-secondary" data-biz-go="catalogue">Catalogue</button>
      </div>
    </div>
    <div class="settings-card">
      <div class="settings-title">Low stock</div>
      ${lowStock.length ? lowStock.slice(0, 6).map((product) => `
        <div class="biz-row">
          <div class="biz-row-main"><strong>${esc(product.name)}</strong><small>${product.stock} left · alert at ${product.low_stock_threshold}</small></div>
          <button type="button" class="connect-button" data-stock-add="${product.id}">Add stock</button>
        </div>`).join("") : `<p class="tiny-note">Nothing is low right now.</p>`}
    </div>
    <div class="settings-card">
      <div class="settings-title">Recent stock activity</div>
      ${state.movements.slice(0, 6).map((movement) => `<div class="biz-row"><div class="biz-row-main"><strong>${movement.delta > 0 ? "+" : ""}${movement.delta} units · ${esc(movement.reason)}</strong><small>${esc(movement.note || "No note")} · ${timeAgo(movement.created_at)}</small></div></div>`).join("") || `<p class="tiny-note">Stock movements appear here.</p>`}
    </div>`;
}

/* ------------------------------------------------------------------ */
/* Products                                                            */
/* ------------------------------------------------------------------ */
function renderProducts() {
  const query = state.search.trim().toLowerCase();
  const rows = state.products.filter((product) => !query || `${product.name} ${product.sku} ${product.barcode} ${product.category}`.toLowerCase().includes(query));
  return `
    <div class="biz-toolbar">
      <button type="button" class="button-primary" id="newProduct">Add product</button>
      <button type="button" class="button-secondary" id="productScan">Scan barcode</button>
    </div>
    <div class="biz-search"><input id="productSearch" placeholder="Search products, SKU or barcode" value="${esc(state.search)}" /></div>
    ${rows.length ? rows.map(productRow).join("") : `<div class="biz-empty"><strong>No products yet</strong><p>Add your first product with a price, barcode and low-stock alert.</p><button class="button-primary" id="emptyAddProduct" type="button">Add product</button></div>`}
    <p class="biz-note">Stock, cost prices and barcodes stay private to your business. Only products you publish appear in a public catalogue.</p>`;
}

function productRow(product: Product) {
  const low = product.stock <= product.low_stock_threshold;
  const image = product.image_path ? `<span class="avatar">${esc(product.name.slice(0, 2).toUpperCase())}</span>` : `<span class="avatar ${product.published ? "" : "amber"}">${esc(product.name.slice(0, 2).toUpperCase())}</span>`;
  return `<div class="biz-row">
    ${image}
    <div class="biz-row-main"><strong>${esc(product.name)}</strong><small>${price(product.price)} · ${product.stock} in stock${low ? " · low stock" : ""}${product.barcode ? ` · ${esc(product.barcode)}` : ""}</small></div>
    <div class="biz-row-value">${product.published ? '<span class="biz-badge ok">Listed</span>' : '<span class="biz-badge">Private</span>'}
      <small>${product.sku ? esc(product.sku) : "No SKU"}</small></div>
    <button type="button" class="connect-button" data-product-edit="${product.id}">Edit</button>
  </div>`;
}

function showProductForm(product?: Product, presetBarcode = "") {
  const business = state.business;
  if (!business) return;
  const editing = Boolean(product);
  openModal(
    `<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">${editing ? "EDIT PRODUCT" : "NEW PRODUCT"}</p><h2>${editing ? esc(product!.name) : "Add a product"}</h2>
     <form id="productForm">
       <div class="modal-field"><label for="pName">NAME</label><input id="pName" maxlength="120" required value="${esc(product?.name ?? "")}" /></div>
       <div class="biz-field-grid">
         <div class="modal-field"><label for="pPrice">PRICE (${esc(currency())})</label><input id="pPrice" type="number" min="0" step="0.01" required value="${product?.price ?? ""}" /></div>
         <div class="modal-field"><label for="pCost">COST PRICE</label><input id="pCost" type="number" min="0" step="0.01" value="${product?.cost_price ?? ""}" /></div>
         <div class="modal-field"><label for="pStock">STOCK</label><input id="pStock" type="number" min="0" step="1" value="${product?.stock ?? 0}" ${editing ? "disabled" : ""} /></div>
         <div class="modal-field"><label for="pLow">LOW-STOCK ALERT AT</label><input id="pLow" type="number" min="0" step="1" value="${product?.low_stock_threshold ?? 3}" /></div>
         <div class="modal-field"><label for="pSku">SKU</label><input id="pSku" maxlength="40" value="${esc(product?.sku ?? "")}" /></div>
         <div class="modal-field"><label for="pBarcode">BARCODE</label><input id="pBarcode" maxlength="40" inputmode="numeric" value="${esc(product?.barcode ?? presetBarcode)}" /></div>
       </div>
       <div class="modal-field"><label for="pCategory">CATEGORY</label><input id="pCategory" maxlength="60" value="${esc(product?.category ?? "")}" placeholder="e.g. Drinks" /></div>
       <div class="modal-field"><label for="pDescription">DESCRIPTION</label><textarea id="pDescription" maxlength="2000">${esc(product?.description ?? "")}</textarea></div>
       <div class="modal-field"><label for="pVariants">VARIANTS</label><input id="pVariants" maxlength="200" value="${esc(product?.variants ?? "")}" placeholder="e.g. Small, Medium, Large" /></div>
       <div class="modal-field"><label for="pDiscount">DISCOUNT (${esc(currency())})</label><input id="pDiscount" type="number" min="0" step="0.01" value="${product?.discount ?? 0}" /></div>
       <div class="modal-field"><label for="pImage">PRODUCT IMAGE</label><input id="pImage" type="file" accept="image/*" /></div>
       <div class="radio-row"><label class="radio-choice"><input type="checkbox" id="pPublished" ${product?.published ? "checked" : ""} /> Show in public catalogue</label></div>
       <p class="modal-note">A public catalogue shows the name, price, description and image you choose — never stock or cost price.</p>
       <div class="modal-actions">${editing ? '<button class="button-secondary" type="button" id="priceHistory">Price history</button><button class="button-secondary danger-action" type="button" id="deleteProduct">Delete</button>' : ""}<button class="button-primary" type="submit">${editing ? "Save" : "Add product"}</button></div>
     </form>`,
    () => {
      if (editing) {
        $("priceHistory").onclick = () => void showPriceHistory(product!.id);
        $("deleteProduct").onclick = async () => {
          const ok = await confirmAction("Delete product", "This removes the product and its stock history link from your catalogue.", "Delete");
          if (!ok) return;
          const { error } = await db.from("business_products").delete().eq("id", product!.id);
          if (error) return toast(error.message);
          $("modalBackdrop").classList.add("hidden");
          await loadAll();
          render();
          toast("Product deleted.");
        };
      }
      $<HTMLFormElement>("productForm").onsubmit = async (event) => {
        event.preventDefault();
        const imageFile = $<HTMLInputElement>("pImage").files?.[0] ?? null;
        let imagePath = product?.image_path ?? null;
        if (imageFile) {
          const path = `${business.id}/${crypto.randomUUID()}.${imageFile.name.split(".").pop() ?? "jpg"}`;
          const upload = await uploadMedia("business-media", path, imageFile, { contentType: imageFile.type });
          if (upload.error || !upload.url) return toast("The image could not be uploaded. Try again or skip it.");
          imagePath = upload.url;
        }
        const payload = {
          business_id: business.id,
          name: $<HTMLInputElement>("pName").value.trim(),
          price: Number($<HTMLInputElement>("pPrice").value || 0),
          cost_price: $<HTMLInputElement>("pCost").value ? Number($<HTMLInputElement>("pCost").value) : null,
          low_stock_threshold: Number($<HTMLInputElement>("pLow").value || 0),
          sku: $<HTMLInputElement>("pSku").value.trim(),
          barcode: $<HTMLInputElement>("pBarcode").value.trim(),
          category: $<HTMLInputElement>("pCategory").value.trim(),
          description: $<HTMLTextAreaElement>("pDescription").value.trim(),
          variants: $<HTMLInputElement>("pVariants").value.trim(),
          discount: Number($<HTMLInputElement>("pDiscount").value || 0),
          image_path: imagePath,
          published: $<HTMLInputElement>("pPublished").checked,
        };
        if (editing) {
          const { error } = await db.from("business_products").update(payload).eq("id", product!.id);
          if (error) return toast(error.message);
          $("modalBackdrop").classList.add("hidden");
          await loadAll();
          render();
          toast("Product saved.");
          return;
        }
        const initial = Number($<HTMLInputElement>("pStock").value || 0);
        const { data, error } = await db.from("business_products").insert({ ...payload, stock: 0 }).select("id").single();
        if (error) return toast(error.message);
        if (initial > 0) {
          const { error: stockError } = await db.rpc("adjust_stock", {
            _product: (data as { id: string }).id,
            _delta: initial,
            _reason: "initial",
            _note: "Opening stock",
          });
          if (stockError) toast(stockError.message);
        }
        $("modalBackdrop").classList.add("hidden");
        await loadAll();
        render();
        toast("Product added.");
      };
    },
  );
}

/* ------------------------------------------------------------------ */
/* Stock                                                               */
/* ------------------------------------------------------------------ */
function renderStock() {
  const query = state.search.trim().toLowerCase();
  const rows = state.products.filter((product) => !query || `${product.name} ${product.sku} ${product.barcode}`.toLowerCase().includes(query));
  return `
    <div class="biz-stats">
      <div class="biz-stat"><span>PRODUCTS</span><strong>${state.products.length}</strong><small>Tracked in the counter</small></div>
      <div class="biz-stat"><span>UNITS</span><strong>${state.products.reduce((sum, product) => sum + product.stock, 0)}</strong><small>Across all products</small></div>
    </div>
    <div class="biz-toolbar">
      <button type="button" class="button-primary" id="stockReceive">Record stock received</button>
      <button type="button" class="button-secondary" id="stockAdjust">Adjust stock</button>
    </div>
    <div class="biz-search"><input id="stockSearch" placeholder="Search the counter" value="${esc(state.search)}" /></div>
    ${rows.length ? rows.map((product) => `<div class="biz-row">
      <div class="biz-row-main"><strong>${esc(product.name)}</strong><small>Alert at ${product.low_stock_threshold} · ${product.stock <= product.low_stock_threshold ? '<span class="biz-badge warn">Low</span>' : "Healthy"}</small></div>
      <div class="qty-control"><button type="button" data-stock-minus="${product.id}">−</button><span>${product.stock}</span><button type="button" data-stock-plus="${product.id}">+</button></div>
      <button type="button" class="connect-button" data-stock-history="${product.id}">History</button>
    </div>`).join("") : `<div class="biz-empty"><strong>The counter is empty</strong><p>Add a product first, then record what you receive and sell.</p><button class="button-primary" id="stockAddProduct" type="button">Add product</button></div>`}
    <p class="biz-note">Every change is stored as a movement, so the counter always matches your recorded stock.</p>`;
}

function showStockForm(productId?: string, reason: "received" | "adjustment" = "received") {
  const products = state.products;
  if (!products.length) return toast("Add a product first.");
  openModal(
    `<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">STOCK COUNTER</p><h2>${reason === "received" ? "Record stock received" : "Adjust stock"}</h2>
     <form id="stockForm">
       <div class="modal-field"><label for="stockProduct">PRODUCT</label><select id="stockProduct">${products.map((product) => `<option value="${product.id}" ${product.id === productId ? "selected" : ""}>${esc(product.name)} (${product.stock})</option>`).join("")}</select></div>
       <div class="modal-field"><label for="stockDelta">QUANTITY</label><input id="stockDelta" type="number" step="1" required placeholder="Use a minus sign to remove" /></div>
       <div class="modal-field"><label for="stockReason">REASON</label><select id="stockReason">
         <option value="received" ${reason === "received" ? "selected" : ""}>Stock received</option>
         <option value="sold" ${reason === "adjustment" ? "selected" : ""}>Stock sold</option>
         <option value="adjustment">Adjustment / count</option>
         <option value="return">Returned</option>
       </select></div>
       <div class="modal-field"><label for="stockNote">NOTE</label><input id="stockNote" maxlength="200" placeholder="Optional" /></div>
       <div class="modal-actions"><button class="button-primary" type="submit">Save movement</button></div>
     </form>`,
    () => {
      $<HTMLFormElement>("stockForm").onsubmit = async (event) => {
        event.preventDefault();
        const delta = Number($<HTMLInputElement>("stockDelta").value);
        if (!delta) return toast("Enter a quantity.");
        const { error } = await db.rpc("adjust_stock", {
          _product: $<HTMLSelectElement>("stockProduct").value,
          _delta: delta,
          _reason: $<HTMLSelectElement>("stockReason").value,
          _note: $<HTMLInputElement>("stockNote").value.trim(),
        });
        if (error) return toast(error.message);
        $("modalBackdrop").classList.add("hidden");
        await loadAll();
        render();
        toast("Stock updated.");
      };
    },
  );
}

async function showStockHistory(productId: string) {
  const product = state.products.find((row) => row.id === productId);
  const { data } = await db
    .from("inventory_movements")
    .select("id,delta,reason,note,created_at")
    .eq("product_id", productId)
    .order("created_at", { ascending: false })
    .limit(40);
  const rows = (data ?? []) as Movement[];
  openModal(
    `<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">STOCK HISTORY</p><h2>${esc(product?.name ?? "Product")}</h2>
     ${rows.length ? rows.map((row) => `<div class="biz-row"><div class="biz-row-main"><strong>${row.delta > 0 ? "+" : ""}${row.delta} · ${esc(row.reason)}</strong><small>${esc(row.note || "No note")} · ${timeAgo(row.created_at)}</small></div></div>`).join("") : '<p class="tiny-note">No movements recorded yet.</p>'}`,
  );
}

/* ------------------------------------------------------------------ */
/* POS                                                                 */
/* ------------------------------------------------------------------ */
function cartTotals(discount = 0) {
  const subtotal = state.cart.reduce((sum, line) => sum + line.quantity * line.unit_price, 0);
  return { subtotal, total: Math.max(0, subtotal - discount) };
}

function renderSell() {
  const query = state.search.trim().toLowerCase();
  const rows = state.products.filter((product) => !query || `${product.name} ${product.barcode} ${product.sku}`.toLowerCase().includes(query));
  const { subtotal } = cartTotals();
  return `
    <div class="biz-toolbar">
      <button type="button" class="button-primary" id="posScan">Scan to sell</button>
      <button type="button" class="button-secondary" id="posCustom">Custom item</button>
    </div>
    <div class="biz-search"><input id="posSearch" placeholder="Search products or scan a barcode" value="${esc(state.search)}" /></div>
    <div class="settings-card">
      <div class="settings-title">Cart · ${state.cart.length} ${state.cart.length === 1 ? "line" : "lines"}</div>
      ${state.cart.length ? state.cart.map((line) => `<div class="cart-row">
        <div class="cart-row-main"><strong>${esc(line.name)}</strong><small>${price(line.unit_price)} each</small></div>
        <div class="qty-control"><button type="button" data-cart-minus="${line.key}">−</button><span>${line.quantity}</span><button type="button" data-cart-plus="${line.key}">+</button></div>
        <div class="biz-row-value">${price(line.quantity * line.unit_price)}</div>
        <button type="button" class="connect-button" data-cart-remove="${line.key}">×</button>
      </div>`).join("") : `<p class="tiny-note">Tap a product to add it to the cart.</p>`}
      <div class="biz-total"><span>SUBTOTAL</span>${price(subtotal)}</div>
      ${state.cart.length ? `<button type="button" class="button-primary full-width" id="posCheckout">Take payment</button>` : ""}
    </div>
    <div class="settings-card">
      <div class="settings-title">Products</div>
      ${rows.length ? rows.slice(0, 40).map((product) => `<div class="biz-row">
        <div class="biz-row-main"><strong>${esc(product.name)}</strong><small>${price(product.price)} · ${product.stock} in stock</small></div>
        <button type="button" class="connect-button" data-pos-add="${product.id}" ${product.stock <= 0 ? "disabled" : ""}>${product.stock <= 0 ? "Out" : "Add"}</button>
      </div>`).join("") : `<p class="tiny-note">No products match. Add products first, or use a custom item.</p>`}
    </div>
    <p class="biz-note">Completing a sale records the transaction, creates a receipt and deducts stock in one step.</p>`;
}

function addToCart(product: Product) {
  const existing = state.cart.find((line) => line.product_id === product.id);
  if (existing) {
    if (existing.quantity + 1 > product.stock) return toast(`Only ${product.stock} left in stock.`);
    existing.quantity += 1;
  } else {
    state.cart.push({ key: crypto.randomUUID(), product_id: product.id, name: product.name, quantity: 1, unit_price: Number(product.price) });
  }
  render();
}

function checkout() {
  const { subtotal } = cartTotals();
  openModal(
    `<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">POINT OF SALE</p><h2>Take payment</h2>
     <form id="checkoutForm">
       <div class="modal-field"><label for="coDiscount">DISCOUNT (${esc(currency())})</label><input id="coDiscount" type="number" min="0" step="0.01" value="0" /></div>
       <div class="modal-field"><label for="coMethod">PAYMENT METHOD</label><select id="coMethod"><option value="cash">Cash</option><option value="transfer">Transfer</option><option value="card">Card</option><option value="pos">POS</option><option value="other">Other</option></select></div>
       <div class="modal-field"><label for="coPaid">AMOUNT PAID (${esc(currency())})</label><input id="coPaid" type="number" min="0" step="0.01" value="${subtotal}" /></div>
       <div class="modal-field"><label for="coCustomer">CUSTOMER NAME (OPTIONAL)</label><input id="coCustomer" maxlength="120" /></div>
       <div class="modal-field"><label for="coPhone">CUSTOMER PHONE (OPTIONAL)</label><input id="coPhone" maxlength="30" inputmode="tel" /></div>
       <div class="biz-total"><span>TOTAL</span><strong>${price(subtotal)}</strong></div>
       <div class="modal-actions"><button class="button-primary" type="submit">Complete sale</button></div>
     </form>`,
    () => {
      const discountInput = $<HTMLInputElement>("coDiscount");
      const refresh = () => {
        const discount = Number(discountInput.value || 0);
        const total = cartTotals(discount).total;
        const node = document.querySelector("#checkoutForm .biz-total strong");
        if (node) node.textContent = price(total);
      };
      discountInput.oninput = refresh;
      $<HTMLFormElement>("checkoutForm").onsubmit = async (event) => {
        event.preventDefault();
        const discount = Number($<HTMLInputElement>("coDiscount").value || 0);
        const paid = Number($<HTMLInputElement>("coPaid").value || 0);
        const total = cartTotals(discount).total;
        if (paid < total) return toast("Amount paid is less than the total.");
        const { data, error } = await db.rpc("complete_sale", {
          _business: state.business!.id,
          _items: state.cart.map((line) => ({ product_id: line.product_id, name: line.name, quantity: line.quantity, unit_price: line.unit_price })),
          _discount: discount,
          _tax: 0,
          _paid: paid,
          _payment_method: $<HTMLSelectElement>("coMethod").value,
          _customer_name: $<HTMLInputElement>("coCustomer").value.trim(),
          _customer_phone: $<HTMLInputElement>("coPhone").value.trim(),
        });
        if (error) return toast(error.message);
        $("modalBackdrop").classList.add("hidden");
        state.cart = [];
        await loadAll();
        render();
        const result = data as { sale_id: string; receipt_number: string; total: number; change: number };
        const sale = state.sales.find((row) => row.id === result.sale_id);
        toast(`Sale recorded · ${result.receipt_number}`);
        if (sale) showReceipt({ sale, items: state.saleItems.filter((item) => item.sale_id === sale.id) });
      };
    },
  );
}

/* ------------------------------------------------------------------ */
/* Receipts                                                            */
/* ------------------------------------------------------------------ */
function renderReceipts() {
  return `
    <div class="biz-stats">
      <div class="biz-stat"><span>RECEIPTS</span><strong>${state.sales.length}</strong><small>Newest first</small></div>
      <div class="biz-stat"><span>TAKEN</span><strong>${price(state.sales.reduce((sum, sale) => sum + Number(sale.total), 0))}</strong><small>All recorded sales</small></div>
    </div>
    ${state.sales.length ? state.sales.map((sale) => `<div class="biz-row">
      <div class="biz-row-main"><strong>${esc(sale.receipt_number)}</strong><small>${new Date(sale.created_at).toLocaleString()} · ${esc(sale.payment_method)}${sale.customer_name ? ` · ${esc(sale.customer_name)}` : ""}</small></div>
      <div class="biz-row-value">${price(sale.total)}<small>${Number(sale.change_due) > 0 ? `Change ${price(sale.change_due)}` : "No change"}</small></div>
      <button type="button" class="connect-button" data-receipt="${sale.id}">Open</button>
    </div>`).join("") : `<div class="biz-empty"><strong>No receipts yet</strong><p>Complete a sale in the Sell tab and its receipt appears here.</p></div>`}
    <p class="biz-note">Receipts are private. Sharing creates a link only the recipient with that link can open, and you can revoke it.</p>`;
}

function receiptHtml(sale: Sale, items: SaleItem[]) {
  const business = state.business!;
  return `<div class="invoice-paper" id="receiptPaper">
    <h3>${esc(business.name)}</h3>
    <div class="invoice-meta">${esc(business.address_label || "Community business")}${business.phone ? ` · ${esc(business.phone)}` : ""}</div>
    <div class="invoice-meta">Receipt ${esc(sale.receipt_number)} · ${new Date(sale.created_at).toLocaleString()}</div>
    ${sale.customer_name ? `<div class="invoice-meta">Customer: ${esc(sale.customer_name)}</div>` : ""}
    <table><thead><tr><th>Item</th><th>Qty</th><th>Amount</th></tr></thead><tbody>
      ${items.map((item) => `<tr><td>${esc(item.name)}</td><td>${item.quantity}</td><td>${price(item.line_total)}</td></tr>`).join("")}
    </tbody></table>
    <div class="invoice-meta">Subtotal ${price(sale.subtotal)}${Number(sale.discount) ? ` · Discount ${price(sale.discount)}` : ""}</div>
    <div class="invoice-total"><span>Total</span><span>${price(sale.total)}</span></div>
    <div class="invoice-meta">Paid ${price(sale.paid)} · ${esc(sale.payment_method)}${Number(sale.change_due) ? ` · Change ${price(sale.change_due)}` : ""}</div>
    <div class="invoice-meta">Thank you for shopping with ${esc(business.name)}.</div>
  </div>`;
}

function showReceipt(payload: { sale: Sale; items: SaleItem[] }) {
  openModal(
    `<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">RECEIPT</p><h2>${esc(payload.sale.receipt_number)}</h2>
     ${receiptHtml(payload.sale, payload.items)}
     <div class="modal-actions">
       <button class="button-secondary" id="receiptPdf">PDF</button>
       <button class="button-secondary" id="receiptPrint">Print</button>
       <button class="button-primary" id="receiptShare">Share</button>
     </div>`,
    () => {
      $("receiptPdf").onclick = () => void receiptPdf(payload);
      $("receiptPrint").onclick = () => void receiptPdf(payload, true);
      $("receiptShare").onclick = async () => {
        const { data, error } = await db.from("share_links").insert({ business_id: state.business!.id, kind: "receipt", ref_id: payload.sale.id }).select("token").single();
        if (error) return toast(error.message);
        const url = `${window.location.origin}/?share=${(data as { token: string }).token}`;
        await shareLink(url, `Receipt ${payload.sale.receipt_number}`);
      };
    },
  );
}

async function receiptPdf(payload: { sale: Sale; items: SaleItem[] }, print = false) {
  const jsPDF = await loadPdf();
  if (!jsPDF) return;
  const business = state.business!;
  const doc = new jsPDF({ unit: "pt", format: [320, 600] });
  let y = 40;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  doc.text(business.name, 20, y);
  y += 16;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.text(business.address_label || "Community business", 20, y);
  y += 11;
  if (business.phone) {
    doc.text(business.phone, 20, y);
    y += 11;
  }
  doc.text(`Receipt ${payload.sale.receipt_number}`, 20, y);
  y += 11;
  doc.text(new Date(payload.sale.created_at).toLocaleString(), 20, y);
  y += 16;
  doc.setFont("helvetica", "bold");
  doc.text("Item", 20, y);
  doc.text("Qty", 210, y, { align: "right" });
  doc.text("Amount", 300, y, { align: "right" });
  y += 8;
  doc.setLineWidth(0.5);
  doc.line(20, y, 300, y);
  y += 12;
  doc.setFont("helvetica", "normal");
  for (const item of payload.items) {
    doc.text(String(item.name).slice(0, 34), 20, y);
    doc.text(String(item.quantity), 210, y, { align: "right" });
    doc.text(price(item.line_total), 300, y, { align: "right" });
    y += 12;
  }
  y += 4;
  doc.line(20, y, 300, y);
  y += 14;
  doc.text(`Subtotal ${price(payload.sale.subtotal)}`, 20, y);
  y += 12;
  if (Number(payload.sale.discount)) {
    doc.text(`Discount ${price(payload.sale.discount)}`, 20, y);
    y += 12;
  }
  doc.setFont("helvetica", "bold");
  doc.text(`Total ${price(payload.sale.total)}`, 20, y);
  y += 14;
  doc.setFont("helvetica", "normal");
  doc.text(`Paid ${price(payload.sale.paid)} (${payload.sale.payment_method})`, 20, y);
  y += 12;
  if (Number(payload.sale.change_due)) {
    doc.text(`Change ${price(payload.sale.change_due)}`, 20, y);
    y += 12;
  }
  doc.text("Thank you.", 20, y);
  const blob = doc.output("blob");
  if (print) return printBlob(blob);
  download(blob as Blob, `receipt-${payload.sale.receipt_number}.pdf`);
}

/* ------------------------------------------------------------------ */
/* Invoices                                                            */
/* ------------------------------------------------------------------ */
function renderInvoices() {
  return `
    <div class="biz-toolbar">
      <button type="button" class="button-primary" id="newInvoice">New invoice</button>
    </div>
    ${state.invoices.length ? state.invoices.map((invoice) => `<div class="biz-row">
      <div class="biz-row-main"><strong>${esc(invoice.number)} · ${price(invoice.total)}</strong><small>${esc(invoice.customer_name || "No customer")} · ${new Date(invoice.created_at).toLocaleDateString()} ${statusBadge(invoice.status)}</small></div>
      <button type="button" class="connect-button" data-invoice-open="${invoice.id}">Open</button>
    </div>`).join("") : `<div class="biz-empty"><strong>No invoices yet</strong><p>Create one, add items and tax, then share it with the customer.</p><button class="button-primary" id="emptyInvoice" type="button">New invoice</button></div>`}
    <p class="biz-note">Invoices stay private until you share a link or send the PDF. Sharing never publishes an invoice publicly.</p>`;
}

function renderInvoiceEditor() {
  const draft = state.draft;
  if (!draft) return `<p class="tiny-note">Start a new invoice.</p>`;
  const subtotal = draft.items.reduce((sum, item) => sum + item.quantity * item.unit_price, 0);
  const discount = Number(draft.invoice.discount ?? 0);
  const taxRate = Number(draft.invoice.tax_rate ?? 0);
  const taxAmount = Math.max(0, (subtotal - discount) * taxRate) / 100;
  const total = Math.max(0, subtotal - discount + taxAmount);
  return `
    <div class="settings-card">
      <div class="settings-title">${draft.invoice.id ? "Edit invoice" : "New invoice"}</div>
      <div class="biz-field-grid">
        <div class="modal-field"><label for="invNumber">NUMBER</label><input id="invNumber" value="${esc(draft.invoice.number ?? "")}" /></div>
        <div class="modal-field"><label for="invStatus">STATUS</label><select id="invStatus">${["draft", "sent", "paid", "void"].map((status) => `<option value="${status}" ${draft.invoice.status === status ? "selected" : ""}>${status}</option>`).join("")}</select></div>
        <div class="modal-field"><label for="invCustomer">CUSTOMER</label><input id="invCustomer" maxlength="120" value="${esc(draft.invoice.customer_name ?? "")}" /></div>
        <div class="modal-field"><label for="invPhone">CUSTOMER PHONE</label><input id="invPhone" maxlength="30" value="${esc(draft.invoice.customer_phone ?? "")}" /></div>
        <div class="modal-field"><label for="invDiscount">DISCOUNT (${esc(currency())})</label><input id="invDiscount" type="number" min="0" step="0.01" value="${discount}" /></div>
        <div class="modal-field"><label for="invTax">TAX %</label><input id="invTax" type="number" min="0" max="100" step="0.01" value="${taxRate}" /></div>
      </div>
      <div class="modal-field"><label for="invNote">NOTE</label><textarea id="invNote" maxlength="500">${esc(draft.invoice.note ?? "")}</textarea></div>
      <div class="modal-field"><label for="invDue">DUE DATE</label><input id="invDue" type="date" value="${draft.invoice.due_date ?? ""}" /></div>
    </div>
    <div class="settings-card">
      <div class="settings-title">Items</div>
      ${draft.items.length ? draft.items.map((item, index) => `<div class="cart-row">
        <div class="cart-row-main"><strong>${esc(item.description)}</strong><small>${item.quantity} × ${price(item.unit_price)}</small></div>
        <div class="biz-row-value">${price(item.quantity * item.unit_price)}</div>
        <button type="button" class="connect-button" data-draft-remove="${index}">×</button>
      </div>`).join("") : `<p class="tiny-note">No items yet.</p>`}
      <div class="biz-toolbar" style="margin-top:8px">
        <button type="button" class="button-secondary" id="draftProductItem">Add product</button>
        <button type="button" class="button-secondary" id="draftCustomItem">Custom item</button>
      </div>
    </div>
    <div class="settings-card">
      <div class="biz-row"><div class="biz-row-main"><strong>Subtotal</strong></div><div class="biz-row-value">${price(subtotal)}</div></div>
      <div class="biz-row"><div class="biz-row-main"><strong>Discount</strong></div><div class="biz-row-value">${price(discount)}</div></div>
      <div class="biz-row"><div class="biz-row-main"><strong>Tax (${taxRate}%)</strong></div><div class="biz-row-value">${price(taxAmount)}</div></div>
      <div class="biz-total"><span>TOTAL</span>${price(total)}</div>
    </div>
    <div class="biz-toolbar">
      <button type="button" class="button-secondary" id="invoiceCancel">Cancel</button>
      <button type="button" class="button-primary" id="invoiceSave">Save invoice</button>
    </div>`;
}

async function beginInvoice(invoice?: Invoice) {
  if (!state.business) return;
  const items: InvoiceItem[] = invoice ? state.invoiceItems.filter((item) => item.invoice_id === invoice.id) : [];
  let number = invoice?.number;
  if (!number) {
    const { data } = await db.rpc("next_invoice_number", { _business: state.business.id });
    number = typeof data === "string" ? data : `INV-${Date.now()}`;
  }
  state.draft = {
    invoice: invoice ? { ...invoice } : { number, status: "draft", discount: 0, tax_rate: 0, customer_name: "", customer_phone: "", note: "" },
    items: items.map((item) => ({ description: item.description, quantity: Number(item.quantity), unit_price: Number(item.unit_price) })),
  };
  state.tab = "invoice-edit";
  render();
}

function captureDraft() {
  const draft = state.draft;
  if (!draft) return;
  const field = <T extends HTMLElement>(id: string) => $(id) as T | null;
  draft.invoice.number = field<HTMLInputElement>("invNumber")?.value.trim() || draft.invoice.number || "";
  draft.invoice.status = field<HTMLSelectElement>("invStatus")?.value ?? draft.invoice.status ?? "draft";
  draft.invoice.customer_name = field<HTMLInputElement>("invCustomer")?.value.trim() ?? draft.invoice.customer_name ?? "";
  draft.invoice.customer_phone = field<HTMLInputElement>("invPhone")?.value.trim() ?? draft.invoice.customer_phone ?? "";
  draft.invoice.discount = Number(field<HTMLInputElement>("invDiscount")?.value || 0);
  draft.invoice.tax_rate = Number(field<HTMLInputElement>("invTax")?.value || 0);
  draft.invoice.note = field<HTMLTextAreaElement>("invNote")?.value ?? draft.invoice.note ?? "";
  draft.invoice.due_date = field<HTMLInputElement>("invDue")?.value || null;
}

async function saveInvoice() {
  captureDraft();
  const draft = state.draft, business = state.business;
  if (!draft || !business) return;
  if (!draft.items.length) return toast("Add at least one item.");
  const subtotal = draft.items.reduce((sum, item) => sum + item.quantity * item.unit_price, 0);
  const discount = Number(draft.invoice.discount ?? 0);
  const taxRate = Number(draft.invoice.tax_rate ?? 0);
  const taxAmount = Math.max(0, (subtotal - discount) * taxRate) / 100;
  const total = Math.max(0, subtotal - discount + taxAmount);
  const payload = {
    business_id: business.id,
    number: draft.invoice.number,
    customer_name: draft.invoice.customer_name ?? "",
    customer_phone: draft.invoice.customer_phone ?? "",
    customer_note: draft.invoice.customer_note ?? "",
    subtotal,
    discount,
    tax_rate: taxRate,
    tax_amount: taxAmount,
    total,
    status: draft.invoice.status ?? "draft",
    note: draft.invoice.note ?? "",
    due_date: draft.invoice.due_date ?? null,
    updated_at: new Date().toISOString(),
  };
  let invoiceId = draft.invoice.id;
  if (invoiceId) {
    const { error } = await db.from("invoices").update(payload).eq("id", invoiceId);
    if (error) return toast(error.message);
    await db.from("invoice_items").delete().eq("invoice_id", invoiceId);
  } else {
    const { data, error } = await db.from("invoices").insert(payload).select("id").single();
    if (error) return toast(error.message);
    invoiceId = (data as { id: string }).id;
  }
  const { error: itemsError } = await db.from("invoice_items").insert(
    draft.items.map((item) => ({
      invoice_id: invoiceId,
      description: item.description,
      quantity: item.quantity,
      unit_price: item.unit_price,
      line_total: item.quantity * item.unit_price,
    })),
  );
  if (itemsError) return toast(itemsError.message);
  state.draft = null;
  state.tab = "invoices";
  await loadAll();
  render();
  toast("Invoice saved.");
}

function showInvoice(invoice: Invoice) {
  const items = state.invoiceItems.filter((item) => item.invoice_id === invoice.id);
  openModal(
    `<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">INVOICE</p><h2>${esc(invoice.number)}</h2>
     ${invoiceHtml(invoice, items)}
     <div class="modal-actions">
       <button class="button-secondary" id="invoiceEdit">Edit</button>
       <button class="button-secondary" id="invoicePdf">PDF</button>
       <button class="button-primary" id="invoiceShare">Share</button>
     </div>`,
    () => {
      $("invoiceEdit").onclick = () => {
        $("modalBackdrop").classList.add("hidden");
        void beginInvoice(invoice);
      };
      $("invoicePdf").onclick = () => void invoicePdf(invoice, items);
      $("invoiceShare").onclick = async () => {
        const { data, error } = await db.from("share_links").insert({ business_id: state.business!.id, kind: "invoice", ref_id: invoice.id }).select("token").single();
        if (error) return toast(error.message);
        const url = `${window.location.origin}/?share=${(data as { token: string }).token}`;
        await shareLink(url, `Invoice ${invoice.number}`);
      };
    },
  );
}

function invoiceHtml(invoice: Invoice, items: InvoiceItem[] | { description: string; quantity: number; unit_price: number }[]) {
  const business = state.business;
  return `<div class="invoice-paper">
    <h3>${esc(business?.name ?? "Business")}</h3>
    <div class="invoice-meta">${esc(business?.address_label || "Community business")}${business?.phone ? ` · ${esc(business.phone)}` : ""}</div>
    <div class="invoice-meta">Invoice ${esc(invoice.number)} · ${new Date(invoice.created_at).toLocaleDateString()} · ${esc(invoice.status)}</div>
    ${invoice.customer_name ? `<div class="invoice-meta">Bill to: ${esc(invoice.customer_name)}${invoice.customer_phone ? ` · ${esc(invoice.customer_phone)}` : ""}</div>` : ""}
    <table><thead><tr><th>Description</th><th>Qty</th><th>Amount</th></tr></thead><tbody>
      ${items.map((item) => `<tr><td>${esc(item.description)}</td><td>${item.quantity}</td><td>${price(item.quantity * item.unit_price)}</td></tr>`).join("")}
    </tbody></table>
    <div class="invoice-meta">Subtotal ${price(invoice.subtotal)}${Number(invoice.discount) ? ` · Discount ${price(invoice.discount)}` : ""}${Number(invoice.tax_amount) ? ` · Tax ${price(invoice.tax_amount)}` : ""}</div>
    <div class="invoice-total"><span>Total</span><span>${price(invoice.total)}</span></div>
    ${invoice.note ? `<div class="invoice-meta">${esc(invoice.note)}</div>` : ""}
  </div>`;
}

async function invoicePdf(invoice: Invoice, items: InvoiceItem[] | { description: string; quantity: number; unit_price: number }[], print = false) {
  const jsPDF = await loadPdf();
  if (!jsPDF) return;
  const business = state.business!;
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  doc.setFont("helvetica", "bold");
  doc.setFontSize(20);
  doc.text(business.name, 40, 60);
  doc.setFontSize(10);
  doc.setFont("helvetica", "normal");
  doc.text(business.address_label || "Community business", 40, 78);
  if (business.phone) doc.text(business.phone, 40, 92);
  doc.setFontSize(16);
  doc.setFont("helvetica", "bold");
  doc.text("INVOICE", 555, 60, { align: "right" });
  doc.setFontSize(10);
  doc.setFont("helvetica", "normal");
  doc.text(invoice.number, 555, 78, { align: "right" });
  doc.text(new Date(invoice.created_at).toLocaleDateString(), 555, 92, { align: "right" });
  doc.text(`Status: ${invoice.status}`, 555, 106, { align: "right" });
  let y = 140;
  if (invoice.customer_name) {
    doc.text("Bill to", 40, y);
    doc.setFont("helvetica", "bold");
    doc.text(invoice.customer_name, 40, y + 14);
    doc.setFont("helvetica", "normal");
    if (invoice.customer_phone) doc.text(invoice.customer_phone, 40, y + 28);
    y += 46;
  }
  doc.setFont("helvetica", "bold");
  doc.text("Description", 40, y);
  doc.text("Qty", 400, y, { align: "right" });
  doc.text("Unit", 470, y, { align: "right" });
  doc.text("Amount", 555, y, { align: "right" });
  y += 8;
  doc.line(40, y, 555, y);
  y += 16;
  doc.setFont("helvetica", "normal");
  for (const item of items) {
    doc.text(String(item.description).slice(0, 60), 40, y);
    doc.text(String(item.quantity), 400, y, { align: "right" });
    doc.text(price(item.unit_price), 470, y, { align: "right" });
    doc.text(price(item.quantity * item.unit_price), 555, y, { align: "right" });
    y += 16;
    if (y > 720) {
      doc.addPage();
      y = 60;
    }
  }
  doc.line(40, y, 555, y);
  y += 18;
  doc.text(`Subtotal: ${price(invoice.subtotal)}`, 555, y, { align: "right" });
  y += 14;
  if (Number(invoice.discount)) {
    doc.text(`Discount: ${price(invoice.discount)}`, 555, y, { align: "right" });
    y += 14;
  }
  if (Number(invoice.tax_amount)) {
    doc.text(`Tax (${invoice.tax_rate}%): ${price(invoice.tax_amount)}`, 555, y, { align: "right" });
    y += 14;
  }
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.text(`Total: ${price(invoice.total)}`, 555, y + 4, { align: "right" });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  if (invoice.note) doc.text(invoice.note.slice(0, 400), 40, 780);
  doc.text("Generated by MY STREET", 40, 812);
  const blob = doc.output("blob");
  if (print) return printBlob(blob);
  download(blob as Blob, `invoice-${invoice.number}.pdf`);
}

/* ------------------------------------------------------------------ */
/* Contacts (customers, suppliers, staff)                              */
/* ------------------------------------------------------------------ */
function renderContacts() {
  const kinds: { id: typeof state.contactKind; label: string }[] = [
    { id: "all", label: "All" },
    { id: "customer", label: "Customers" },
    { id: "supplier", label: "Suppliers" },
    { id: "staff", label: "Staff" },
  ];
  const rows = state.contacts.filter((contact) => state.contactKind === "all" || contact.kind === state.contactKind);
  return `
    <div class="discovery-tabs">
      ${kinds.map((kind) => `<button type="button" class="discovery-tab ${state.contactKind === kind.id ? "selected" : ""}" data-contact-filter="${kind.id}">${kind.label}</button>`).join("")}
    </div>
    <div class="biz-toolbar"><button type="button" class="button-primary" id="addContact">Add a contact</button></div>
    ${rows.length ? rows.map((contact) => `<div class="biz-row">
      <div class="biz-row-main"><strong>${esc(contact.name)}</strong><small>${esc(contact.kind)}${contact.phone ? ` · ${esc(contact.phone)}` : ""}${contact.email ? ` · ${esc(contact.email)}` : ""}${contact.note ? ` · ${esc(contact.note.slice(0, 80))}` : ""}</small></div>
      <button type="button" class="connect-button" data-contact-edit="${contact.id}">Edit</button>
    </div>`).join("") : `<div class="biz-empty"><strong>No contacts yet</strong><p>Keep customers, suppliers and staff in one private list.</p></div>`}
    <p class="biz-note">Customers, suppliers and staff are private to your business. Nothing here appears publicly.</p>`;
}

function showContactForm(contact?: Contact) {
  const business = state.business;
  if (!business) return;
  const editing = Boolean(contact);
  openModal(
    `<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">BUSINESS CONTACT</p><h2>${editing ? esc(contact!.name) : "Add a contact"}</h2>
     <form id="contactForm">
       <div class="modal-field"><label for="cKind">TYPE</label><select id="cKind">${([["customer", "Customer"], ["supplier", "Supplier"], ["staff", "Staff"]] as const).map(([id, label]) => `<option value="${id}" ${contact?.kind === id ? "selected" : ""}>${label}</option>`).join("")}</select></div>
       <div class="modal-field"><label for="cName">NAME</label><input id="cName" maxlength="120" required value="${esc(contact?.name ?? "")}" /></div>
       <div class="biz-field-grid">
         <div class="modal-field"><label for="cPhone">PHONE</label><input id="cPhone" maxlength="40" inputmode="tel" value="${esc(contact?.phone ?? "")}" /></div>
         <div class="modal-field"><label for="cEmail">EMAIL</label><input id="cEmail" type="email" maxlength="120" value="${esc(contact?.email ?? "")}" /></div>
       </div>
       <div class="modal-field"><label for="cNote">NOTE</label><input id="cNote" maxlength="200" value="${esc(contact?.note ?? "")}" placeholder="Optional" /></div>
       <p class="modal-note">Only you and your business can see this contact.</p>
       <div class="modal-actions">${editing ? '<button class="button-secondary danger-action" type="button" id="deleteContact">Delete</button>' : ""}<button class="button-primary" type="submit">${editing ? "Save" : "Add contact"}</button></div>
     </form>`,
    () => {
      if (editing) {
        $("deleteContact").onclick = async () => {
          const ok = await confirmAction("Delete contact", "Remove this contact from your business list?", "Delete");
          if (!ok) return;
          const { error } = await db.from("business_contacts").delete().eq("id", contact!.id);
          if (error) return toast(error.message);
          $("modalBackdrop").classList.add("hidden");
          await loadAll();
          render();
          toast("Contact deleted.");
        };
      }
      $<HTMLFormElement>("contactForm").onsubmit = async (event) => {
        event.preventDefault();
        const payload = {
          business_id: business.id,
          kind: $<HTMLSelectElement>("cKind").value,
          name: $<HTMLInputElement>("cName").value.trim(),
          phone: $<HTMLInputElement>("cPhone").value.trim(),
          email: $<HTMLInputElement>("cEmail").value.trim(),
          note: $<HTMLInputElement>("cNote").value.trim(),
        };
        const { error } = editing
          ? await db.from("business_contacts")
              .update({ ...payload, updated_at: new Date().toISOString() })
              .eq("id", contact!.id)
          : await db.from("business_contacts").insert(payload);
        if (error) return toast(error.message);
        $("modalBackdrop").classList.add("hidden");
        await loadAll();
        render();
        toast(editing ? "Contact saved." : "Contact added.");
      };
    },
  );
}

/* ------------------------------------------------------------------ */
/* Price history                                                       */
/* ------------------------------------------------------------------ */
async function showPriceHistory(productId: string) {
  const product = state.products.find((row) => row.id === productId);
  const { data, error } = await db
    .from("product_price_history")
    .select("id,old_price,new_price,changed_at")
    .eq("product_id", productId)
    .order("changed_at", { ascending: false })
    .limit(50);
  const rows = (data ?? []) as PriceChange[];
  openModal(
    `<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">PRICE HISTORY</p><h2>${esc(product?.name ?? "Product")}</h2>
     ${error ? '<p class="tiny-note">Price history is unavailable until the database update is applied.</p>' : rows.length ? rows.map((row) => `<div class="biz-row"><div class="biz-row-main"><strong>${row.old_price == null ? "Opening price" : price(Number(row.old_price))} → ${price(Number(row.new_price))}</strong><small>${new Date(row.changed_at).toLocaleString()}</small></div></div>`).join("") : '<p class="tiny-note">No price changes recorded yet. Every future change is logged here.</p>'}
     <p class="biz-note">Only you can see this history. Cost prices are never included.</p>`,
  );
}

/* ------------------------------------------------------------------ */
/* Catalogue                                                           */
/* ------------------------------------------------------------------ */
function renderCatalogue() {
  const business = state.business!;
  const published = state.products.filter((product) => product.published);
  const link = `${window.location.origin}/?catalogue=${business.id}`;
  return `
    <div class="biz-stats">
      <div class="biz-stat"><span>PUBLISHED</span><strong>${published.length}</strong><small>${state.products.length - published.length} private</small></div>
      <div class="biz-stat"><span>STATE</span><strong style="font-size:12px">${business.catalogue_published ? '<span class="biz-badge ok">Live</span>' : '<span class="biz-badge">Off</span>'}</strong><small>Only you control this</small></div>
    </div>
    <div class="settings-card">
      <div class="settings-title">Catalogue link</div>
      ${business.catalogue_published ? `<div class="share-link-box">${esc(link)}</div>` : `<p class="tiny-note">Publish the catalogue to create a public link.</p>`}
      <div class="biz-toolbar">
        <button type="button" class="button-primary" id="publishCatalogue">${business.catalogue_published ? "Unpublish" : "Publish catalogue"}</button>
        <button type="button" class="button-secondary" id="shareCatalogue" ${business.catalogue_published ? "" : "disabled"}>Share link</button>
      </div>
      <div class="biz-toolbar">
        <button type="button" class="button-secondary" id="cataloguePdf">Download PDF</button>
        <button type="button" class="button-secondary" id="previewCatalogue" ${business.catalogue_published ? "" : "disabled"}>Preview</button>
      </div>
    </div>
    <div class="settings-card">
      <div class="settings-title">Products in the catalogue</div>
      ${state.products.length ? state.products.map((product) => `<div class="biz-row">
        <div class="biz-row-main"><strong>${esc(product.name)}</strong><small>${price(product.price)}${product.category ? ` · ${esc(product.category)}` : ""}</small></div>
        <label class="radio-choice" style="flex:0 0 auto"><input type="checkbox" data-publish="${product.id}" ${product.published ? "checked" : ""} /> Public</label>
      </div>`).join("") : `<p class="tiny-note">Add products first.</p>`}
    </div>
    <p class="biz-note">The catalogue only shows published products. Stock counts, cost prices and barcodes never appear publicly.</p>`;
}

async function cataloguePdf() {
  const jsPDF = await loadPdf();
  if (!jsPDF) return;
  const business = state.business!;
  const products = state.products.filter((product) => product.published);
  if (!products.length) return toast("Publish at least one product first.");
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  doc.setFont("helvetica", "bold");
  doc.setFontSize(22);
  doc.text(business.name, 40, 64);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.text(business.address_label || "Community business", 40, 82);
  if (business.phone) doc.text(business.phone, 40, 96);
  doc.setFontSize(9);
  doc.text(`Catalogue · ${new Date().toLocaleDateString()}`, 555, 64, { align: "right" });
  let y = 130;
  for (const product of products) {
    if (y > 720) {
      doc.addPage();
      y = 60;
    }
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.text(product.name.slice(0, 70), 40, y);
    doc.text(price(product.price), 555, y, { align: "right" });
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    let textY = y + 14;
    if (product.category) {
      doc.text(product.category.slice(0, 60), 40, textY);
      textY += 12;
    }
    if (product.description) {
      const lines = doc.splitTextToSize(product.description, 500).slice(0, 4) as string[];
      doc.text(lines, 40, textY);
      textY += lines.length * 11;
    }
    doc.setDrawColor(232, 237, 239);
    doc.line(40, textY + 4, 555, textY + 4);
    y = textY + 22;
  }
  doc.setFontSize(8);
  doc.text("Published by the business on MY STREET. Prices and availability are set by the business.", 40, 812);
  download(doc.output("blob") as Blob, `catalogue-${business.name.replace(/\W+/g, "-").toLowerCase()}.pdf`);
}

/* ------------------------------------------------------------------ */
/* Reports                                                             */
/* ------------------------------------------------------------------ */
function periodStart(period: typeof state.period) {
  const now = Date.now();
  if (period === "today") return new Date(new Date().setHours(0, 0, 0, 0)).getTime();
  if (period === "7") return now - 7 * 86_400_000;
  if (period === "30") return now - 30 * 86_400_000;
  return 0;
}

function renderReports() {
  const start = periodStart(state.period);
  const sales = state.sales.filter((sale) => new Date(sale.created_at).getTime() >= start);
  const ids = new Set(sales.map((sale) => sale.id));
  const items = state.saleItems.filter((item) => ids.has(item.sale_id));
  const revenue = sales.reduce((sum, sale) => sum + Number(sale.total), 0);
  const units = items.reduce((sum, item) => sum + Number(item.quantity), 0);
  const best = new Map<string, { quantity: number; revenue: number }>();
  for (const item of items) {
    const entry = best.get(item.name) ?? { quantity: 0, revenue: 0 };
    entry.quantity += Number(item.quantity);
    entry.revenue += Number(item.line_total);
    best.set(item.name, entry);
  }
  const top = [...best.entries()].sort((a, b) => b[1].quantity - a[1].quantity).slice(0, 8);
  const lowStock = state.products.filter((product) => product.stock <= product.low_stock_threshold);
  return `
    <div class="discovery-tabs" id="reportTabs">
      ${([["today", "Today"], ["7", "7 days"], ["30", "30 days"], ["all", "All time"]] as const).map(([id, label]) => `<button type="button" class="discovery-tab ${state.period === id ? "selected" : ""}" data-period="${id}">${label}</button>`).join("")}
    </div>
    <div class="biz-stats">
      <div class="biz-stat"><span>REVENUE</span><strong>${price(revenue)}</strong><small>${sales.length} transactions</small></div>
      <div class="biz-stat"><span>ITEMS SOLD</span><strong>${units}</strong><small>${items.length} lines</small></div>
      <div class="biz-stat"><span>AVERAGE SALE</span><strong>${price(sales.length ? revenue / sales.length : 0)}</strong><small>Per transaction</small></div>
      <div class="biz-stat"><span>LOW STOCK</span><strong>${lowStock.length}</strong><small>Products to restock</small></div>
    </div>
    <div class="settings-card">
      <div class="settings-title">Best sellers</div>
      ${top.length ? `<table class="data-table"><thead><tr><th>Product</th><th>Units</th><th>Revenue</th></tr></thead><tbody>${top.map(([name, entry]) => `<tr><td>${esc(name)}</td><td>${entry.quantity}</td><td>${price(entry.revenue)}</td></tr>`).join("")}</tbody></table>` : `<p class="tiny-note">No sales in this period.</p>`}
    </div>
    <div class="settings-card">
      <div class="settings-title">Recent transactions</div>
      ${sales.slice(0, 10).map((sale) => `<div class="biz-row"><div class="biz-row-main"><strong>${esc(sale.receipt_number)}</strong><small>${new Date(sale.created_at).toLocaleString()} · ${esc(sale.payment_method)}</small></div><div class="biz-row-value">${price(sale.total)}</div></div>`).join("") || `<p class="tiny-note">Nothing recorded in this period.</p>`}
    </div>
    <div class="settings-card">
      <div class="settings-title">Inventory</div>
      ${state.products.length ? `<table class="data-table"><thead><tr><th>Product</th><th>Stock</th><th>Value</th></tr></thead><tbody>${state.products.slice(0, 20).map((product) => `<tr><td>${esc(product.name)}</td><td>${product.stock}${product.stock <= product.low_stock_threshold ? " ⚠" : ""}</td><td>${price(product.stock * Number(product.cost_price ?? product.price))}</td></tr>`).join("")}</tbody></table>` : `<p class="tiny-note">Add products to see inventory value.</p>`}
    </div>
    <p class="biz-note">Every number above comes from your recorded sales and stock. Nothing is estimated.</p>`;
}

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */
function renderSettings() {
  const business = state.business!;
  return `
    <div class="settings-card">
      <div class="settings-title">Business profile</div>
      <div class="biz-row"><div class="biz-row-main"><strong>${esc(business.name)}</strong><small>${esc(placeLabel(business.category))} · ${esc(business.address_label || "No location label")}</small></div><button type="button" class="connect-button" id="editBusiness">Edit</button></div>
      <div class="biz-row"><div class="biz-row-main"><strong>Verification</strong><small>${business.verification_status === "verified" ? "Verified business" : "Not verified yet"}</small></div>${badgeFor(business.verification_status)}</div>
      ${business.verification_status !== "verified" ? `<button type="button" class="button-secondary full-width" id="businessVerify">${business.verification_status === "pending" ? "Verification in review" : "Apply for business verification"}</button>` : ""}
    </div>
    <div class="settings-card">
      <div class="settings-title">Map listing</div>
      <div class="setting-row">
        <div class="setting-icon mint"><svg viewBox="0 0 24 24"><path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/></svg></div>
        <div><strong>Show on the community map</strong><span>A one-time 500-coin fee lists your public business details.</span></div>
        <span class="check-mark">${business.is_listed ? "Listed" : "Not listed"}</span>
      </div>
      <button type="button" class="button-secondary full-width" id="buyMapListing" ${business.is_listed || business.verification_status !== "verified" ? "disabled" : ""}>${business.is_listed ? "Already on the map" : "List on the map — 500 coins"}</button>
      <p class="biz-note">Private stock, invoices, receipts and reports are never part of the map listing.</p>
    </div>
    <div class="settings-card">
      <div class="settings-title">Fees &amp; promotion</div>
      <div class="setting-row">
        <div><strong>Business verification</strong><span>2,000 coins, one-time. Opens a verification request for review.</span></div>
        ${badgeFor(business.verification_status)}
      </div>
      <button type="button" class="button-secondary full-width" id="payVerification" ${business.verification_status === "verified" || business.verification_status === "pending" ? "disabled" : ""}>Pay 2,000 coins for verification</button>
      <div class="setting-row" style="margin-top:12px">
        <div><strong>Pin a group</strong><span>20 coins per day, up to 30 days. Verified businesses only.</span></div>
      </div>
      <button type="button" class="button-secondary full-width" id="buyPin" ${business.verification_status === "verified" ? "" : "disabled"}>Pin a group</button>
      <div class="setting-row" style="margin-top:12px">
        <div><strong>Sponsor My Street</strong><span>5,000 coins for 365 days. Three slots exist on the platform.</span></div>
      </div>
      <button type="button" class="button-secondary full-width" id="buySponsorship" ${business.verification_status === "verified" ? "" : "disabled"}>Become a sponsor — 5,000 coins</button>
      <p class="biz-note">Fees are paid from your wallet. The ledger records every payment; nothing is charged twice.</p>
    </div>
    <div class="settings-card">
      <div class="settings-title">Store details</div>
      <p class="tiny-note">Currency ${esc(business.currency)}. Contact details published with the listing: phone ${business.phone ? "yes" : "not set"}.</p>
      <button type="button" class="button-secondary full-width" id="editBusiness2">Update contact and hours</button>
    </div>
    <div class="settings-card">
      <div class="settings-title">Data</div>
      <p class="tiny-note">Deleting your business removes its products, stock history, invoices and receipts.</p>
      <button type="button" class="button-secondary full-width danger-action" id="deleteBusiness">Delete business</button>
    </div>`;
}

async function showPinForm(): Promise<void> {
  const business = state.business;
  if (!business) return;
  const { data, error } = await db
    .from("groups")
    .select("id,name,state_name")
    .eq("status", "approved")
    .order("name")
    .limit(100);
  if (error) return toast(error.message);
  const groups = (data ?? []) as { id: string; name: string; state_name: string }[];
  if (!groups.length) return toast("No approved groups to pin yet.");

  openModal(
    `<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">PROMOTION</p><h2>Pin a group</h2>
     <p class="tiny-note">20 coins per day. The pin runs for the number of days you choose, up to 30.</p>
     <div class="modal-field"><label for="pinGroup">GROUP</label>
       <select id="pinGroup">${groups
         .map((group) => `<option value="${esc(group.id)}">${esc(group.name)}${group.state_name ? ` · ${esc(group.state_name)}` : ""}</option>`)
         .join("")}</select></div>
     <div class="modal-field"><label for="pinDays">DAYS (1–30)</label><input id="pinDays" type="number" min="1" max="30" value="7" /></div>
     <p class="modal-note" id="pinCost">7 days cost 140 coins.</p>
     <div class="modal-actions"><button class="button-secondary" id="pinCancel">Cancel</button><button class="button-primary" id="pinSubmit">Pay and pin</button></div>`,
    () => {
      const days = $<HTMLInputElement>("pinDays");
      const cost = $("pinCost");
      const update = () => {
        const value = Number(days.value);
        cost.textContent = Number.isFinite(value) && value >= 1 && value <= 30
          ? `${value} ${value === 1 ? "day costs" : "days cost"} ${value * 20} coins.`
          : "Choose between 1 and 30 days.";
      };
      days.oninput = update;
      update();
      $("pinCancel").onclick = () => $("modalBackdrop").classList.add("hidden");
      $<HTMLButtonElement>("pinSubmit").onclick = async () => {
        const value = Number(days.value);
        if (!Number.isFinite(value) || value < 1 || value > 30) return toast("Choose between 1 and 30 days.");
        const button = $<HTMLButtonElement>("pinSubmit");
        button.disabled = true;
        button.textContent = "Pinning…";
        const { error: pinError } = await db.rpc("buy_group_pin", {
          _business: business.id,
          _group: $<HTMLSelectElement>("pinGroup").value,
          _days: value,
        });
        button.disabled = false;
        button.textContent = "Pay and pin";
        if (pinError) return toast(pinError.message);
        $("modalBackdrop").classList.add("hidden");
        toast(`Group pinned for ${value} ${value === 1 ? "day" : "days"} for ${value * 20} coins.`);
        render();
      };
    },
  );
}

function showBusinessForm(existing?: Business) {
  const editing = Boolean(existing);
  const business = existing ?? state.business;
  openModal(
    `<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">MY BUSINESS</p><h2>${editing ? "Edit business" : "Create your business"}</h2>
     <form id="businessForm">
       <div class="modal-field"><label for="bName">BUSINESS NAME</label><input id="bName" maxlength="100" required value="${esc(business?.name ?? "")}" /></div>
       <div class="modal-field"><label for="bCategory">CATEGORY</label><select id="bCategory">${PLACE_CATEGORIES.filter((category) => category.id !== "all").map((category) => `<option value="${category.id}" ${business?.category === category.id ? "selected" : ""}>${category.label}</option>`).join("")}</select></div>
       <div class="modal-field"><label for="bDescription">DESCRIPTION</label><textarea id="bDescription" maxlength="2000">${esc(business?.description ?? "")}</textarea></div>
       <div class="modal-field"><label for="bPhone">PUBLIC PHONE</label><input id="bPhone" maxlength="30" inputmode="tel" value="${esc(business?.phone ?? "")}" /></div>
       <div class="modal-field"><label for="bEmail">EMAIL</label><input id="bEmail" type="email" maxlength="120" value="${esc(business?.email ?? "")}" /></div>
       <div class="modal-field"><label for="bAddress">AREA (NO HOUSE NUMBER)</label><input id="bAddress" maxlength="160" value="${esc(business?.address_label ?? "")}" placeholder="e.g. Etembe Street, Calabar South" /></div>
       <div class="modal-field"><label for="bHours">OPENING HOURS</label><input id="bHours" maxlength="160" value="${esc(business?.hours ?? "")}" /></div>
       <div class="modal-field"><label for="bCurrency">CURRENCY</label><input id="bCurrency" maxlength="3" value="${esc(business?.currency ?? "NGN")}" /></div>
       <div class="biz-toolbar"><button type="button" class="button-secondary" id="bLocate">Use my location for the pin</button></div>
       <div class="modal-field"><label for="bCoords">PIN (OPTIONAL)</label><input id="bCoords" placeholder="latitude, longitude" value="${business?.latitude != null && business?.longitude != null ? `${business.latitude}, ${business.longitude}` : ""}" /></div>
       <p class="modal-note">Never publish a private home address. Your exact location is not shown to customers.</p>
       <div class="modal-actions"><button class="button-primary" type="submit">${editing ? "Save" : "Create business"}</button></div>
     </form>`,
    () => {
      $("bLocate").onclick = () => {
        if (!navigator.geolocation) return toast("This device cannot share a location.");
        navigator.geolocation.getCurrentPosition(
          (position) => {
            $<HTMLInputElement>("bCoords").value = `${position.coords.latitude.toFixed(6)}, ${position.coords.longitude.toFixed(6)}`;
            toast("Pin set from your location.");
          },
          () => toast("Location was not shared."),
        );
      };
      $<HTMLFormElement>("businessForm").onsubmit = async (event) => {
        event.preventDefault();
        const coords = $<HTMLInputElement>("bCoords").value.split(",").map((part) => Number(part.trim()));
        const payload = {
          name: $<HTMLInputElement>("bName").value.trim(),
          category: $<HTMLSelectElement>("bCategory").value,
          description: $<HTMLTextAreaElement>("bDescription").value.trim(),
          phone: $<HTMLInputElement>("bPhone").value.trim(),
          email: $<HTMLInputElement>("bEmail").value.trim(),
          address_label: $<HTMLInputElement>("bAddress").value.trim(),
          hours: $<HTMLInputElement>("bHours").value.trim(),
          currency: ($<HTMLInputElement>("bCurrency").value.trim() || "NGN").toUpperCase(),
          latitude: coords.length === 2 && Number.isFinite(coords[0]) ? coords[0] : null,
          longitude: coords.length === 2 && Number.isFinite(coords[1]) ? coords[1] : null,
        };
        if (editing) {
          const { error } = await db.from("businesses").update(payload).eq("id", business!.id);
          if (error) return toast(error.message);
          await loadBusiness();
          $("modalBackdrop").classList.add("hidden");
          render();
          toast("Business updated.");
          return;
        }
        const { data: session } = await supabase.auth.getUser();
        const { error } = await db.from("businesses").insert({ ...payload, owner_id: session.user?.id }).select("id").single();
        if (error) return toast(error.message);
        await loadBusiness();
        $("modalBackdrop").classList.add("hidden");
        await loadAll();
        state.tab = "overview";
        render();
        toast("Business created.");
      };
    },
  );
}

/* ------------------------------------------------------------------ */
/* Barcode scanner and product lookup                                  */
/* ------------------------------------------------------------------ */
async function openScanner(onCode: (code: string) => void) {
  const cameraAvailable = Boolean(navigator.mediaDevices?.getUserMedia);
  openModal(
    `<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">SCANNER</p><h2>Scan barcode or QR</h2>
     <div id="scanHolder"></div>
     <p class="tiny-note" id="scanStatus">${cameraAvailable ? "Point the camera at the barcode." : "This device has no camera scanner. Type the code below."}</p>
     <div class="biz-search"><input id="manualCode" placeholder="Enter barcode or QR value" inputmode="numeric" /></div>
     <div class="modal-actions"><button class="button-secondary" id="scanStop">Stop camera</button><button class="button-primary" id="manualLookup">Use this code</button></div>`,
    () => {
      const holder = $("scanHolder");
      const status = $("scanStatus");
      state.scannerStop?.();
      state.scannerStop = null;
      if (cameraAvailable) {
        holder.innerHTML = `<div class="scan-frame"><video id="scanVideo" muted playsinline></video><div class="scan-line"></div><div class="scan-hint">Scanning…</div></div>`;
        void (async () => {
          try {
            const { BrowserMultiFormatReader } = await import("@zxing/library");
            const reader = new BrowserMultiFormatReader(undefined, 250);
            const video = $<HTMLVideoElement>("scanVideo");
            let handled = false;
            const controls = (await reader.decodeFromVideoDevice(null, video, (result) => {
              if (!result || handled) return;
              handled = true;
              const text = result.getText().trim();
              state.scannerStop?.();
              state.scannerStop = null;
              $("modalBackdrop").classList.add("hidden");
              if (text) onCode(text);
            })) as { stop?: () => void } | undefined;
            state.scannerStop = () => {
              try {
                controls?.stop?.();
              } catch {
                /* stream already stopped */
              }
              try {
                reader.reset();
              } catch {
                /* reader already reset */
              }
              if (video.srcObject instanceof MediaStream) video.srcObject.getTracks().forEach((track) => track.stop());
            };
          } catch (err) {
            status.textContent = `Camera scanning is unavailable (${err instanceof Error ? err.message : "permission denied"}). Type the code instead.`;
          }
        })();
      }
      $("modalClosePlaceholder")?.addEventListener("click", () => state.scannerStop?.());
      $("manualLookup").onclick = () => {
        const code = $<HTMLInputElement>("manualCode").value.trim();
        if (!code) return toast("Enter a code.");
        state.scannerStop?.();
        state.scannerStop = null;
        $("modalBackdrop").classList.add("hidden");
        onCode(code);
      };
      $("scanStop").onclick = () => {
        state.scannerStop?.();
        state.scannerStop = null;
        status.textContent = "Camera stopped. You can still type the code.";
      };
    },
  );
}

type LookupResult = {
  found: boolean;
  name: string;
  brand: string;
  quantity: string;
  categories: string;
  image: string;
  source: string;
};

async function lookupBarcode(code: string): Promise<LookupResult | null> {
  try {
    const res = await fetch(`https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=product_name,brands,quantity,categories,image_front_small_url`, {
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return null;
    const body = (await res.json()) as {
      status?: number;
      product?: { product_name?: string; brands?: string; quantity?: string; categories?: string; image_front_small_url?: string };
    };
    if (body.status !== 1 || !body.product) return null;
    return {
      found: true,
      name: body.product.product_name ?? "",
      brand: body.product.brands ?? "",
      quantity: body.product.quantity ?? "",
      categories: body.product.categories ?? "",
      image: body.product.image_front_small_url ?? "",
      source: "Open Food Facts (community database)",
    };
  } catch {
    return null;
  }
}

function showLookup(code: string) {
  void (async () => {
    toast("Looking up this barcode…");
    const result = await lookupBarcode(code);
    const existing = state.products.find((product) => product.barcode === code);
    const discrepancy = Boolean(result?.name && existing?.name && !existing.name.toLowerCase().includes(result.name.toLowerCase().slice(0, 6)));
    openModal(
      `<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">PRODUCT LOOKUP</p><h2>${esc(code)}</h2>
       ${result ? `<div class="map-place-row">
         ${result.image ? `<img class="map-place-photo" src="${esc(result.image)}" alt="${esc(result.name)}" />` : '<span class="avatar blue">?</span>'}
         <div class="map-item-copy"><strong>${esc(result.name || "Unnamed product")}</strong><small>${esc([result.brand, result.quantity, result.categories].filter(Boolean).join(" · ") || "No extra details")}</small></div>
       </div>` : `<p class="tiny-note">No reliable match in the open product database. That does not mean the product is fake — it may simply not be listed.</p>`}
       <div class="biz-row"><div class="biz-row-main"><strong>Result basis</strong><small>${result ? `Database match from ${esc(result.source)}. Community-contributed data, not manufacturer-confirmed.` : "No reliable match."}</small></div><span class="biz-badge ${result ? "ok" : "warn"}">${result ? "Information matched" : "No match"}</span></div>
       ${existing ? `<div class="biz-row"><div class="biz-row-main"><strong>In your catalogue</strong><small>${esc(existing.name)} · ${price(existing.price)} · ${existing.stock} in stock</small></div><span class="biz-badge ${discrepancy ? "bad" : "ok"}">${discrepancy ? "Potential discrepancy" : "Matches your record"}</span></div>` : ""}
       ${discrepancy ? `<p class="tiny-note">The database name differs from your product record. Check the packaging before recording a price; a barcode alone cannot prove a product is genuine.</p>` : ""}
       <div class="modal-actions">
         <button class="button-secondary" id="lookupExisting">${existing ? "Edit product" : "Add as product"}</button>
         <button class="button-primary" id="lookupPrice">${existing ? "Update price" : "Record price"}</button>
       </div>`,
      () => {
        const openForm = () => {
          $("modalBackdrop").classList.add("hidden");
          if (existing) showProductForm(existing);
          else
            showProductForm(
              undefined,
              code,
            );
        };
        $("lookupExisting").onclick = openForm;
        $("lookupPrice").onclick = () => {
          $("modalBackdrop").classList.add("hidden");
          if (existing) {
            openModal(
              `<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">PRICE RECORD</p><h2>${esc(existing.name)}</h2>
               <form id="priceForm"><div class="modal-field"><label for="newPrice">NEW PRICE (${esc(currency())})</label><input id="newPrice" type="number" min="0" step="0.01" required value="${existing.price}" /></div>
               <div class="modal-actions"><button class="button-primary" type="submit">Save price</button></div></form>`,
              () => {
                $<HTMLFormElement>("priceForm").onsubmit = async (event) => {
                  event.preventDefault();
                  const { error } = await db.from("business_products").update({ price: Number($<HTMLInputElement>("newPrice").value || 0) }).eq("id", existing.id);
                  if (error) return toast(error.message);
                  $("modalBackdrop").classList.add("hidden");
                  await loadAll();
                  render();
                  toast("Price updated.");
                };
              },
            );
          } else openForm();
        };
      },
    );
  })();
}

/* ------------------------------------------------------------------ */
/* Wiring                                                              */
/* ------------------------------------------------------------------ */
function wire() {
  const body = $("businessBody");
  body.querySelectorAll<HTMLElement>("[data-biz-go]").forEach((button) => {
    button.onclick = () => {
      state.tab = button.dataset["bizGo"] as Tab;
      render();
    };
  });
  body.querySelectorAll<HTMLElement>("[data-contact-filter]").forEach((button) => {
    button.onclick = () => {
      state.contactKind = button.dataset["contactFilter"] as typeof state.contactKind;
      render();
    };
  });
  $("addContact")?.addEventListener("click", () => showContactForm());
  body.querySelectorAll<HTMLElement>("[data-contact-edit]").forEach((button) => {
    button.onclick = () => {
      const contact = state.contacts.find((row) => row.id === button.dataset["contactEdit"]);
      if (contact) showContactForm(contact);
    };
  });
  $("newProduct")?.addEventListener("click", () => showProductForm());
  $("emptyAddProduct")?.addEventListener("click", () => showProductForm());
  $("stockAddProduct")?.addEventListener("click", () => showProductForm());
  $("productScan")?.addEventListener("click", () => void openScanner((code) => showLookup(code)));
  $("overviewScan")?.addEventListener("click", () => void openScanner((code) => showLookup(code)));
  $("posScan")?.addEventListener("click", () =>
    void openScanner((code) => {
      const product = state.products.find((row) => row.barcode === code);
      if (product) addToCart(product);
      else showLookup(code);
    }),
  );
  $("stockReceive")?.addEventListener("click", () => showStockForm(undefined, "received"));
  $("stockAdjust")?.addEventListener("click", () => showStockForm(undefined, "adjustment"));
  const search = $<HTMLInputElement>("productSearch") ?? $<HTMLInputElement>("stockSearch") ?? $<HTMLInputElement>("posSearch");
  if (search) {
    search.oninput = () => {
      state.search = search.value;
      const focusId = search.id;
      render();
      const next = $(focusId) as HTMLInputElement | null;
      if (next) {
        next.focus();
        next.setSelectionRange(next.value.length, next.value.length);
      }
    };
  }
  body.querySelectorAll<HTMLElement>("[data-product-edit]").forEach((button) => {
    button.onclick = () => {
      const product = state.products.find((row) => row.id === button.dataset["productEdit"]);
      if (product) showProductForm(product);
    };
  });
  body.querySelectorAll<HTMLElement>("[data-stock-add]").forEach((button) => {
    button.onclick = () => showStockForm(button.dataset["stockAdd"], "received");
  });
  body.querySelectorAll<HTMLElement>("[data-stock-plus]").forEach((button) => {
    button.onclick = () => void quickStock(button.dataset["stockPlus"]!, 1);
  });
  body.querySelectorAll<HTMLElement>("[data-stock-minus]").forEach((button) => {
    button.onclick = () => void quickStock(button.dataset["stockMinus"]!, -1);
  });
  body.querySelectorAll<HTMLElement>("[data-stock-history]").forEach((button) => {
    button.onclick = () => void showStockHistory(button.dataset["stockHistory"]!);
  });
  body.querySelectorAll<HTMLElement>("[data-pos-add]").forEach((button) => {
    button.onclick = () => {
      const product = state.products.find((row) => row.id === button.dataset["posAdd"]);
      if (product) addToCart(product);
    };
  });
  body.querySelectorAll<HTMLElement>("[data-cart-plus]").forEach((button) => {
    button.onclick = () => {
      const line = state.cart.find((row) => row.key === button.dataset["cartPlus"]);
      if (!line) return;
      const product = state.products.find((row) => row.id === line.product_id);
      if (product && line.quantity + 1 > product.stock) return toast(`Only ${product.stock} left.`);
      line.quantity += 1;
      render();
    };
  });
  body.querySelectorAll<HTMLElement>("[data-cart-minus]").forEach((button) => {
    button.onclick = () => {
      const line = state.cart.find((row) => row.key === button.dataset["cartMinus"]);
      if (!line) return;
      line.quantity -= 1;
      if (line.quantity <= 0) state.cart = state.cart.filter((row) => row.key !== line.key);
      render();
    };
  });
  body.querySelectorAll<HTMLElement>("[data-cart-remove]").forEach((button) => {
    button.onclick = () => {
      state.cart = state.cart.filter((row) => row.key !== button.dataset["cartRemove"]);
      render();
    };
  });
  $("posCheckout")?.addEventListener("click", () => checkout());
  $("posCustom")?.addEventListener("click", () => {
    openModal(
      `<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">CUSTOM ITEM</p><h2>Add an item</h2>
       <form id="customForm"><div class="modal-field"><label for="customName">DESCRIPTION</label><input id="customName" maxlength="120" required /></div>
       <div class="biz-field-grid"><div class="modal-field"><label for="customQty">QUANTITY</label><input id="customQty" type="number" min="1" step="1" value="1" required /></div>
       <div class="modal-field"><label for="customPrice">PRICE</label><input id="customPrice" type="number" min="0" step="0.01" required /></div></div>
       <div class="modal-actions"><button class="button-primary" type="submit">Add to cart</button></div></form>`,
      () => {
        $<HTMLFormElement>("customForm").onsubmit = (event) => {
          event.preventDefault();
          state.cart.push({
            key: crypto.randomUUID(),
            product_id: null,
            name: $<HTMLInputElement>("customName").value.trim(),
            quantity: Math.max(1, Number($<HTMLInputElement>("customQty").value || 1)),
            unit_price: Math.max(0, Number($<HTMLInputElement>("customPrice").value || 0)),
          });
          $("modalBackdrop").classList.add("hidden");
          render();
        };
      },
    );
  });
  body.querySelectorAll<HTMLElement>("[data-receipt]").forEach((button) => {
    button.onclick = () => {
      const sale = state.sales.find((row) => row.id === button.dataset["receipt"]);
      if (sale) showReceipt({ sale, items: state.saleItems.filter((item) => item.sale_id === sale.id) });
    };
  });
  $("newInvoice")?.addEventListener("click", () => void beginInvoice());
  $("emptyInvoice")?.addEventListener("click", () => void beginInvoice());
  body.querySelectorAll<HTMLElement>("[data-invoice-open]").forEach((button) => {
    button.onclick = () => {
      const invoice = state.invoices.find((row) => row.id === button.dataset["invoiceOpen"]);
      if (invoice) showInvoice(invoice);
    };
  });
  body.querySelectorAll<HTMLElement>("[data-period]").forEach((button) => {
    button.onclick = () => {
      state.period = button.dataset["period"] as typeof state.period;
      render();
    };
  });
  body.querySelectorAll<HTMLElement>("[data-publish]").forEach((checkbox) => {
    (checkbox as HTMLInputElement).onchange = async () => {
      const { error } = await db
        .from("business_products")
        .update({ published: (checkbox as HTMLInputElement).checked })
        .eq("id", checkbox.dataset["publish"]!);
      if (error) return toast(error.message);
      await loadAll();
      render();
      toast((checkbox as HTMLInputElement).checked ? "Product is in the catalogue." : "Product removed from the catalogue.");
    };
  });
  $("publishCatalogue")?.addEventListener("click", async () => {
    const next = !state.business!.catalogue_published;
    if (next && !state.products.some((product) => product.published)) return toast("Publish at least one product first.");
    const { error } = await db.from("businesses").update({ catalogue_published: next }).eq("id", state.business!.id);
    if (error) return toast(error.message);
    await loadBusiness();
    render();
    toast(next ? "Catalogue is live." : "Catalogue unpublished.");
  });
  $("shareCatalogue")?.addEventListener("click", () => {
    void shareLink(`${window.location.origin}/?catalogue=${state.business!.id}`, `${state.business!.name} catalogue`);
  });
  $("previewCatalogue")?.addEventListener("click", () => void showPublicCatalogue(state.business!.id));
  $("cataloguePdf")?.addEventListener("click", () => void cataloguePdf());
  $("editBusiness")?.addEventListener("click", () => showBusinessForm(state.business!));
  $("editBusiness2")?.addEventListener("click", () => showBusinessForm(state.business!));
  $("businessVerify")?.addEventListener("click", () => startBusinessVerification());
  $("buyMapListing")?.addEventListener("click", async () => {
    const ok = await confirmAction("List on the map", "This charges 500 coins from your wallet and lists your public business details.", "Pay 500 coins");
    if (!ok) return;
    const { error } = await db.rpc("buy_map_listing", { _business: state.business!.id });
    if (error) return toast(error.message);
    await loadBusiness();
    render();
    toast("Your business is on the map.");
  });
  $("payVerification")?.addEventListener("click", async () => {
    const ok = await confirmAction("Business verification", "This charges 2,000 coins and opens a verification request. An administrator reviews it before you become verified.", "Pay 2,000 coins");
    if (!ok) return;
    const { error } = await db.rpc("pay_business_verification", { _business: state.business!.id });
    if (error) return toast(error.message);
    await loadBusiness();
    render();
    toast("Verification fee paid. Your request is in review.");
  });
  $("buyPin")?.addEventListener("click", () => void showPinForm());
  $("buySponsorship")?.addEventListener("click", async () => {
    const ok = await confirmAction("Sponsor My Street", "This charges 5,000 coins and marks your business as a gold sponsor for 365 days.", "Pay 5,000 coins");
    if (!ok) return;
    const { error } = await db.rpc("buy_sponsorship", { _business: state.business!.id });
    if (error) return toast(error.message);
    render();
    toast("Sponsorship active for 365 days.");
  });
  $("deleteBusiness")?.addEventListener("click", async () => {
    const ok = await confirmAction("Delete business", "This removes the business, its products, stock history, invoices and receipts.", "Delete everything");
    if (!ok) return;
    const { error } = await db.from("businesses").delete().eq("id", state.business!.id);
    if (error) return toast(error.message);
    state.business = null;
    state.products = [];
    state.sales = [];
    state.invoices = [];
    state.cart = [];
    render();
    toast("Business deleted.");
  });
  if (state.tab === "invoice-edit") {
    body.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>("input, select, textarea").forEach((field) => {
      field.addEventListener("change", () => captureDraft());
    });
    body.querySelectorAll<HTMLElement>("[data-draft-remove]").forEach((button) => {
      button.onclick = () => {
        captureDraft();
        state.draft!.items.splice(Number(button.dataset["draftRemove"]), 1);
        render();
      };
    });
    $("draftProductItem")?.addEventListener("click", () => {
      captureDraft();
      openModal(
        `<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">INVOICE ITEM</p><h2>Add a product</h2>
         ${state.products.length ? state.products.map((product) => `<div class="biz-row"><div class="biz-row-main"><strong>${esc(product.name)}</strong><small>${price(product.price)}</small></div><button type="button" class="connect-button" data-add-item="${product.id}">Add</button></div>`).join("") : '<p class="tiny-note">No products yet.</p>'}`,
        () => {
          $("modalCard").querySelectorAll<HTMLElement>("[data-add-item]").forEach((button) => {
            button.onclick = () => {
              const product = state.products.find((row) => row.id === button.dataset["addItem"]);
              if (!product) return;
              state.draft!.items.push({ description: product.name, quantity: 1, unit_price: Number(product.price) });
              $("modalBackdrop").classList.add("hidden");
              render();
            };
          });
        },
      );
    });
    $("draftCustomItem")?.addEventListener("click", () => {
      captureDraft();
      openModal(
        `<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">INVOICE ITEM</p><h2>Custom item</h2>
         <form id="invoiceItemForm"><div class="modal-field"><label for="itemDesc">DESCRIPTION</label><input id="itemDesc" maxlength="120" required /></div>
         <div class="biz-field-grid"><div class="modal-field"><label for="itemQty">QUANTITY</label><input id="itemQty" type="number" min="0.01" step="0.01" value="1" required /></div>
         <div class="modal-field"><label for="itemPrice">UNIT PRICE</label><input id="itemPrice" type="number" min="0" step="0.01" required /></div></div>
         <div class="modal-actions"><button class="button-primary" type="submit">Add item</button></div></form>`,
        () => {
          $<HTMLFormElement>("invoiceItemForm").onsubmit = (event) => {
            event.preventDefault();
            state.draft!.items.push({
              description: $<HTMLInputElement>("itemDesc").value.trim(),
              quantity: Number($<HTMLInputElement>("itemQty").value || 1),
              unit_price: Number($<HTMLInputElement>("itemPrice").value || 0),
            });
            $("modalBackdrop").classList.add("hidden");
            render();
          };
        },
      );
    });
    $("invoiceCancel")?.addEventListener("click", () => {
      state.draft = null;
      state.tab = "invoices";
      render();
    });
    $("invoiceSave")?.addEventListener("click", () => void saveInvoice());
  }
}

async function quickStock(productId: string, delta: number) {
  const { error } = await db.rpc("adjust_stock", { _product: productId, _delta: delta, _reason: delta > 0 ? "received" : "adjustment", _note: "" });
  if (error) return toast(error.message);
  await loadAll();
  render();
}

async function loadPdf() {
  try {
    const module = await import("jspdf");
    return module.jsPDF;
  } catch {
    toast("The PDF library is unavailable. Reload the app and try again.");
    return null;
  }
}

function printBlob(blob: Blob) {
  const url = URL.createObjectURL(blob);
  const tab = window.open(url, "_blank");
  if (!tab) toast("Allow pop-ups to print this document.");
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/* ------------------------------------------------------------------ */
/* Public catalogue and shared documents                               */
/* ------------------------------------------------------------------ */
type PublicCatalogue = {
  business: { id: string; name: string; category: string; description: string; phone: string; email: string; address_label: string; hours: string; currency: string; verification_status: string };
  products: { id: string; name: string; category: string; description: string; price: number; discount: number; image_path: string | null; variants: string }[];
};

export async function showPublicCatalogue(businessId: string) {
  const screen = $("catalogueScreen");
  const body = $("catalogueBody");
  if (!screen || !body) return;
  screen.classList.remove("hidden");
  body.innerHTML = `<p class="tiny-note">Loading catalogue…</p>`;
  const { data, error } = await db.rpc("public_catalogue", { _business: businessId });
  if (error || !data) {
    body.innerHTML = `<div class="biz-empty"><strong>Catalogue unavailable</strong><p>This catalogue is not published, or the business has not shared it.</p></div>`;
    return;
  }
  const catalogue = data as PublicCatalogue;
  const { data: session } = await supabase.auth.getUser();
  const ownBusiness = state.business?.id === businessId;
  const existingFollow = session.user
    ? (((await db.from("business_follows").select("id").eq("business_id", businessId).eq("follower_id", session.user.id).maybeSingle()).data) as { id: string } | null)
    : null;
  $("catalogueTitle").textContent = catalogue.business.name;
  $("catalogueSubtitle").textContent = `${placeLabel(catalogue.business.category)} · Public catalogue`;
  const paths = catalogue.products.map((product) => product.image_path).filter((path): path is string => Boolean(path));
  const images = paths.length ? await mediaUrls("business-media", paths, 3600) : new Map<string, string>();
  body.innerHTML = `
    ${catalogue.business.description ? `<p class="map-detail-text">${esc(catalogue.business.description)}</p>` : ""}
    <div class="settings-card">
      <div class="settings-title">${esc(catalogue.business.name)}</div>
      <div class="setting-row"><div class="setting-icon mint"><svg viewBox="0 0 24 24"><path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/></svg></div><div><strong>${esc(catalogue.business.address_label || "Community business")}</strong><span>${esc(catalogue.business.hours || "Opening hours not shared")}</span></div>${catalogue.business.verification_status === "verified" ? '<span class="biz-badge ok">Verified</span>' : ""}</div>
      ${catalogue.business.phone ? `<div class="setting-row"><div class="setting-icon blue"><svg viewBox="0 0 24 24"><path d="M5 4h4l2 5-2.5 1.5a12 12 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2Z"/></svg></div><div><strong>${esc(catalogue.business.phone)}</strong><span>Call the business</span></div><a class="connect-button" href="tel:${esc(catalogue.business.phone)}">Call</a></div>` : ""}
    </div>
    ${catalogue.products.length ? catalogue.products.map((product) => `<div class="biz-row">
      ${product.image_path && images.get(product.image_path) ? `<img class="map-place-photo" src="${images.get(product.image_path)}" alt="${esc(product.name)}" />` : `<span class="avatar">${esc(product.name.slice(0, 2).toUpperCase())}</span>`}
      <div class="biz-row-main"><strong>${esc(product.name)}</strong><small>${esc(product.category || "Product")}${product.variants ? ` · ${esc(product.variants)}` : ""}</small>${product.description ? `<small>${esc(product.description.slice(0, 120))}</small>` : ""}</div>
      <div class="biz-row-value">${money(Number(product.price), catalogue.business.currency)}${Number(product.discount) ? `<small>Save ${money(Number(product.discount), catalogue.business.currency)}</small>` : ""}</div>
    </div>`).join("") : `<div class="biz-empty"><strong>No products published</strong><p>This business has not published any products yet.</p></div>`}
    ${!ownBusiness ? `<div class="biz-toolbar"><button type="button" class="${existingFollow ? "button-secondary" : "button-primary"}" id="followBusiness">${existingFollow ? "Unfollow business" : "Follow business"}</button></div>` : ""}
    <p class="biz-note">Published by the business on MY STREET. Prices and availability are set by the business; a listing is not a guarantee of product authenticity.</p>`;
  const followButton = $("followBusiness");
  if (followButton) {
    followButton.onclick = async () => {
      if (!session.user) return toast("Sign in to follow businesses.");
      const on = Boolean(existingFollow);
      const { error: followError } = on
        ? await db.from("business_follows").delete().eq("business_id", businessId).eq("follower_id", session.user.id)
        : await db.from("business_follows").insert({ business_id: businessId });
      if (followError) return toast(followError.message);
      window.dispatchEvent(new CustomEvent("my-street:business-follow-changed"));
      toast(on ? "Stopped following this business." : "Following this business. Their posts appear in your feed.");
      await showPublicCatalogue(businessId);
    };
  }
}

export function closeCatalogue() {
  $("catalogueScreen")?.classList.add("hidden");
}

type SharedDocument = {
  kind: "invoice" | "receipt";
  business: { name: string; phone: string; address_label: string; currency: string };
  document: Record<string, string | number | null>;
  items: { description?: string; name?: string; quantity: number; unit_price: number; line_total?: number }[];
};

export async function showSharedDocument(token: string) {
  const screen = $("shareScreen");
  const body = $("shareBody");
  if (!screen || !body) return;
  screen.classList.remove("hidden");
  body.innerHTML = `<p class="tiny-note">Opening document…</p>`;
  const { data, error } = await db.rpc("shared_document", { _token: token });
  if (error || !data) {
    body.innerHTML = `<div class="biz-empty"><strong>Link unavailable</strong><p>This share link was revoked or does not exist.</p></div>`;
    return;
  }
  const payload = data as SharedDocument;
  const document_ = payload.document;
  const currency = payload.business.currency || "NGN";
  const total = Number(document_["total"] ?? 0);
  $("shareTitle").textContent = payload.kind === "invoice" ? `Invoice ${String(document_["number"] ?? "")}` : `Receipt ${String(document_["receipt_number"] ?? "")}`;
  $("shareSubtitle").textContent = payload.business.name;
  body.innerHTML = `<div class="invoice-paper" id="sharedPaper">
      <h3>${esc(payload.business.name)}</h3>
      <div class="invoice-meta">${esc(payload.business.address_label || "Community business")}${payload.business.phone ? ` · ${esc(payload.business.phone)}` : ""}</div>
      <div class="invoice-meta">${payload.kind === "invoice" ? `Invoice ${esc(String(document_["number"] ?? ""))}` : `Receipt ${esc(String(document_["receipt_number"] ?? ""))}`} · ${new Date(String(document_["created_at"] ?? Date.now())).toLocaleDateString()}</div>
      ${document_["customer_name"] ? `<div class="invoice-meta">Customer: ${esc(String(document_["customer_name"]))}</div>` : ""}
      <table><thead><tr><th>Item</th><th>Qty</th><th>Amount</th></tr></thead><tbody>
        ${payload.items.map((item) => `<tr><td>${esc(item.description ?? item.name ?? "Item")}</td><td>${item.quantity}</td><td>${money(Number(item.line_total ?? item.quantity * item.unit_price), currency)}</td></tr>`).join("")}
      </tbody></table>
      <div class="invoice-total"><span>Total</span><span>${money(total, currency)}</span></div>
      ${payload.kind === "receipt" ? `<div class="invoice-meta">Paid ${money(Number(document_["paid"] ?? 0), currency)} · ${esc(String(document_["payment_method"] ?? ""))}</div>` : ""}
      ${document_["note"] ? `<div class="invoice-meta">${esc(String(document_["note"]))}</div>` : ""}
    </div>
    <p class="biz-note">Shared privately with you by the business. This link can be revoked at any time.</p>`;
}

export function closeShare() {
  $("shareScreen")?.classList.add("hidden");
}

/** Boot hooks for the public screens and the workspace back button. */
export function mountBusiness() {
  $("businessClose")?.addEventListener("click", closeBusiness);
  $("catalogueClose")?.addEventListener("click", closeCatalogue);
  $("shareClose")?.addEventListener("click", closeShare);
  const params = new URLSearchParams(window.location.search);
  const catalogue = params.get("catalogue");
  const share = params.get("share");
  if (catalogue) void showPublicCatalogue(catalogue);
  if (share) void showSharedDocument(share);
  window.addEventListener("my-street:signed-in", () => void loadBusiness());
  window.addEventListener("my-street:open-catalogue", (event) => {
    const id = (event as CustomEvent<string>).detail;
    if (id) void showPublicCatalogue(id);
  });
}
