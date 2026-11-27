import assert from "node:assert/strict";
import { test } from "node:test";
import { PDFDocument } from "pdf-lib";
import { config } from "../src/config.js";
import { HomeboxApiError, homebox } from "../src/homebox/client.js";
import { generateLabelSheetPdf, resolveEntityLabelEntries, urlLabelEntries, labelSheetFilename } from "../src/homebox/labelSheet.js";

test("urlLabelEntries infers kind from the URL path and ignores blank lines", () => {
  const entries = urlLabelEntries([
    "https://example.com/item/abc",
    "https://example.com/location/def",
    "https://example.com/other/ghi",
    "  ",
  ]);
  assert.deepEqual(
    entries.map((entry) => entry.kind),
    ["item", "location", "url"],
  );
  assert.equal(entries.length, 3);
});

test("resolveEntityLabelEntries builds web URLs and uses the entity name as caption", async () => {
  const original = homebox.get.bind(homebox);
  homebox.get = (async (path: string) => {
    if (path === "/v1/entities/item-1") return { id: "item-1", name: "Drill", entityType: { isLocation: false } };
    if (path === "/v1/entities/loc-1") return { id: "loc-1", name: "Garage", entityType: { isLocation: true } };
    throw new Error(`Unexpected path ${path}`);
  }) as typeof homebox.get;

  try {
    const { entries, notFound } = await resolveEntityLabelEntries(["item-1", "loc-1"]);
    assert.deepEqual(entries, [
      { url: `${config.homebox.webUrl}/item/item-1`, caption: "Drill", kind: "item" },
      { url: `${config.homebox.webUrl}/location/loc-1`, caption: "Garage", kind: "location" },
    ]);
    assert.deepEqual(notFound, []);
  } finally {
    homebox.get = original;
  }
});

test("resolveEntityLabelEntries skips a deleted id instead of aborting the whole batch", async () => {
  const original = homebox.get.bind(homebox);
  homebox.get = (async (path: string) => {
    if (path === "/v1/entities/item-1") return { id: "item-1", name: "Drill", entityType: { isLocation: false } };
    if (path === "/v1/entities/gone") throw new HomeboxApiError(404, path, { error: "not found" });
    throw new Error(`Unexpected path ${path}`);
  }) as typeof homebox.get;

  try {
    const { entries, notFound } = await resolveEntityLabelEntries(["item-1", "gone"]);
    assert.deepEqual(entries, [{ url: `${config.homebox.webUrl}/item/item-1`, caption: "Drill", kind: "item" }]);
    assert.deepEqual(notFound, ["gone"]);
  } finally {
    homebox.get = original;
  }
});

test("resolveEntityLabelEntries still throws on a non-404 error", async () => {
  const original = homebox.get.bind(homebox);
  homebox.get = (async () => {
    throw new HomeboxApiError(401, "/v1/entities/item-1", { error: "unauthorized" });
  }) as typeof homebox.get;

  try {
    await assert.rejects(() => resolveEntityLabelEntries(["item-1"]), HomeboxApiError);
  } finally {
    homebox.get = original;
  }
});

test("generateLabelSheetPdf produces valid PDF bytes for a handful of entries", async () => {
  const bytes = await generateLabelSheetPdf(
    [
      { url: "https://example.com/item/a", caption: "Item A", kind: "item" },
      { url: "https://example.com/location/b", caption: "Location B", kind: "location" },
    ],
    { cols: 5, brandingText: "Test Household" },
  );
  const header = Buffer.from(bytes.slice(0, 5)).toString("ascii");
  assert.equal(header, "%PDF-");
  assert.ok(bytes.byteLength > 500);
});

test("generateLabelSheetPdf rejects an empty entry list", async () => {
  await assert.rejects(() => generateLabelSheetPdf([]), /No label entries/);
});

test("generateLabelSheetPdf spans multiple pages once entries exceed one page's capacity", async () => {
  const manyEntries = Array.from({ length: 60 }, (_, i) => ({
    url: `https://example.com/item/${i}`,
    caption: `Item ${i}`,
    kind: "item" as const,
  }));
  const bytes = await generateLabelSheetPdf(manyEntries, { cols: 5 });
  const doc = await PDFDocument.load(bytes);
  assert.ok(doc.getPageCount() >= 2);
});

test("labelSheetFilename names single item/location sheets after their caption", () => {
  assert.equal(labelSheetFilename([{ url: "u", caption: "Caja de herramientas (garaje)", kind: "item" }]), "Caja-de-herramientas-garaje-qr.pdf");
  assert.equal(labelSheetFilename([{ url: "u", caption: "Estantería Ñ", kind: "location" }]), "Estanteria-N-qr.pdf");
  assert.equal(labelSheetFilename([{ url: "u", caption: "???", kind: "item" }]), "qr-sheet.pdf");
  assert.equal(labelSheetFilename([{ url: "https://x/item/1", caption: "https://x/item/1", kind: "url" }]), "qr-sheet.pdf");
  assert.equal(
    labelSheetFilename([
      { url: "a", caption: "A", kind: "item" },
      { url: "b", caption: "B", kind: "item" },
    ]),
    "qr-sheet.pdf",
  );
});

test("generateLabelSheetPdf fits 30 labels per A4 page in the original 5 x 6 grid", async () => {
  const entries = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ url: `https://example.com/item/${i}`, caption: `Item ${i}`, kind: "item" as const }));
  assert.equal((await PDFDocument.load(await generateLabelSheetPdf(entries(30)))).getPageCount(), 1);
  assert.equal((await PDFDocument.load(await generateLabelSheetPdf(entries(31)))).getPageCount(), 2);
});

/** Every text string drawn on a generated sheet, decoded from its content streams. */
async function sheetText(bytes: Uint8Array): Promise<string> {
  const { inflateSync } = await import("node:zlib");
  const raw = Buffer.from(bytes).toString("latin1");
  let text = "";
  for (const match of raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    let body: string;
    try {
      body = inflateSync(Buffer.from(match[1], "latin1")).toString("latin1");
    } catch {
      body = match[1];
    }
    for (const hex of body.matchAll(/<([0-9A-Fa-f]+)> Tj/g)) text += Buffer.from(hex[1], "hex").toString("latin1") + "\n";
  }
  return text;
}

test("generateLabelSheetPdf prints only the branding by default, never the item name", async () => {
  const entry = [{ url: "https://example.com/item/1", caption: "Taladro Bosch 18V", kind: "item" as const }];

  const plain = await sheetText(await generateLabelSheetPdf(entry));
  assert.ok(plain.includes("luisriverag"));
  assert.ok(!plain.includes("Taladro"));

  const named = await sheetText(await generateLabelSheetPdf(entry, { showNames: true }));
  assert.ok(named.includes("Taladro"));
});
