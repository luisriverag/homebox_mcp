import QRCode from "qrcode";
import { PDFDocument, PDFFont, PageSizes, StandardFonts, rgb } from "pdf-lib";
import { config } from "../config.js";
import { HomeboxApiError, homebox } from "./client.js";
import type { EntityOut } from "./entityMerge.js";
import { LABEL_EMOJI_PNG_BASE64 } from "./labelEmoji.js";

/** PDF points per millimeter (PDF space is 72 points per inch). */
const MM = 72 / 25.4;

// Geometry measured from the original ReportLab label script's output, so
// sheets print onto the same label stock: A4, 5 columns of 40 mm cells from
// a 5 mm left margin, the first QR's top 15 mm below the page top, rows 40 mm
// apart, a 30.5 mm QR centered in its cell, and under it a 3.8 mm 🛠️ image,
// a 1 mm gap and 8 pt Helvetica text, centered as one group.
const MARGIN_LEFT_MM = 5;
const MARGIN_RIGHT_MM = 5;
const FIRST_QR_TOP_MM = 15;
const MARGIN_BOTTOM_MM = 10;
const ROW_PITCH_MM = 40;
const QR_SIDE_MM = 30.5;
const EMOJI_SIDE_MM = 3.8;
const EMOJI_GAP_MM = 1;
const FOOTER_FONT_SIZE = 8;
/** Text baseline and emoji bottom, measured down from the QR's bottom edge. */
const TEXT_BASELINE_BELOW_QR_PT = 9.921;
const EMOJI_BOTTOM_BELOW_QR_PT = 12.291;
/** How far the footer reaches below the QR, for fitting rows on a page. */
const FOOTER_DEPTH_MM = EMOJI_BOTTOM_BELOW_QR_PT / MM;

export interface LabelEntry {
  /** The URL the QR code encodes -- normally a Homebox item/location page. */
  url: string;
  /** Text printed under the QR code. */
  caption: string;
  /** Whether the QR points at an item, a location, or a caller-supplied URL. */
  kind: "item" | "location" | "url";
}

export interface ResolvedLabelEntries {
  entries: LabelEntry[];
  /** IDs that no longer resolve to an entity (e.g. deleted since the caller last listed them). */
  notFound: string[];
}

/**
 * Resolve item/location IDs to label entries by fetching each entity's name
 * and building its web-UI URL. Items and locations are both "entities" in
 * Homebox's API -- entityType.isLocation is what distinguishes them and
 * picks the URL route.
 *
 * A single stale id (deleted since the caller listed it) is skipped rather
 * than aborting the whole batch -- a 50-id label sheet shouldn't fail
 * outright because one of the 50 no longer exists. Any other error (auth,
 * network, a non-404 API failure) still propagates, since that's not a
 * per-id problem the caller can route around.
 */
export async function resolveEntityLabelEntries(ids: string[]): Promise<ResolvedLabelEntries> {
  const entries: LabelEntry[] = [];
  const notFound: string[] = [];
  for (const id of ids) {
    let entity: EntityOut;
    try {
      entity = await homebox.get<EntityOut>(`/v1/entities/${id}`);
    } catch (err) {
      if (err instanceof HomeboxApiError && err.status === 404) {
        notFound.push(id);
        continue;
      }
      throw err;
    }
    entries.push(entityLabelEntry({ ...entity, id: entity.id ?? id }));
  }
  return { entries, notFound };
}

/** A label for an entity already fetched (e.g. from a location walk or a tag search). */
export function entityLabelEntry(entity: EntityOut): LabelEntry {
  const id = String(entity.id);
  const isLocation = Boolean(entity.entityType?.isLocation);
  return {
    url: `${config.homebox.webUrl}/${isLocation ? "location" : "item"}/${id}`,
    caption: entity.name?.trim() || id,
    kind: isLocation ? "location" : "item",
  };
}

/**
 * Every item carrying a tag (not locations, which can be tagged too), paging
 * through /v1/entities with the same tags filter items_list uses. Stops after
 * maxItems and reports truncation.
 */
export async function itemsWithTag(
  tagId: string,
  maxItems: number = config.maxBulkActionItems,
): Promise<{ items: EntityOut[]; truncated: boolean }> {
  const items: EntityOut[] = [];
  for (let page = 1; ; page++) {
    const response = await homebox.get<{ items?: EntityOut[] } | EntityOut[]>("/v1/entities", {
      tags: [tagId],
      page,
      pageSize: 200,
    });
    const batch = Array.isArray(response) ? response : (response.items ?? []);
    for (const entity of batch) {
      if (entity.entityType?.isLocation || !entity.id) continue;
      if (items.length >= maxItems) return { items, truncated: true };
      items.push(entity);
    }
    if (batch.length < 200) return { items, truncated: false };
  }
}

/** Build label entries directly from caller-supplied URLs (e.g. a hand-picked list), inferring kind from the path. */
export function urlLabelEntries(urls: string[]): LabelEntry[] {
  return urls
    .map((raw) => raw.trim())
    .filter(Boolean)
    .map((url) => ({
      url,
      caption: url,
      kind: url.includes("/location/") ? "location" : url.includes("/item/") ? "item" : "url",
    }));
}

/**
 * File name for a generated sheet: "<caption>-qr.pdf" for a single item or
 * location (so "send me the drill's QR" arrives as drill-qr.pdf), otherwise
 * "qr-sheet.pdf". Only ASCII letters, digits, '-' and '_' survive, so the
 * name is safe in a URI path and as a chat attachment name.
 */
export function labelSheetFilename(entries: LabelEntry[]): string {
  if (entries.length === 1 && entries[0].kind !== "url") {
    const slug = entries[0].caption
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^A-Za-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60)
      .replace(/-+$/g, "");
    if (slug) return `${slug}-qr.pdf`;
  }
  return "qr-sheet.pdf";
}

function truncateToWidth(text: string, font: PDFFont, size: number, maxWidth: number): string {
  if (font.widthOfTextAtSize(text, size) <= maxWidth) return text;
  let truncated = text;
  while (truncated.length > 1 && font.widthOfTextAtSize(`${truncated}…`, size) > maxWidth) {
    truncated = truncated.slice(0, -1);
  }
  return `${truncated}…`;
}

export interface GenerateLabelSheetOptions {
  /** Labels per row on the A4 page. Default 5, the original 40 mm cells. */
  cols?: number;
  /** Also print each entry's name before the branding text. Off by default, as in the original. */
  showNames?: boolean;
  /**
   * Text appended to every caption after " · " (e.g. "luisriverag"). Defaults
   * to LABEL_BRANDING_TEXT; pass "" for names only.
   */
  brandingText?: string;
}

/**
 * Render a printable A4 sheet of QR-code labels, one per entry, in a grid
 * with as many rows as fit the page, in the original label script's layout:
 * the QR code and under it "🛠️ <branding>" ("🛠️ <name> · <branding>" with
 * showNames).
 */
export async function generateLabelSheetPdf(
  entries: LabelEntry[],
  options: GenerateLabelSheetOptions = {},
): Promise<Uint8Array> {
  if (entries.length === 0) {
    throw new Error("No label entries to render -- resolve at least one item, location, or URL first.");
  }

  const cols = Math.max(1, Math.min(10, Math.trunc(options.cols ?? 5)));
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const emoji = await pdfDoc.embedPng(Buffer.from(LABEL_EMOJI_PNG_BASE64, "base64"));
  const branding = (options.brandingText ?? config.labelBrandingText).trim();

  const [pageWidth, pageHeight] = PageSizes.A4;
  const marginLeft = MARGIN_LEFT_MM * MM;
  const cellWidth = (pageWidth - marginLeft - MARGIN_RIGHT_MM * MM) / cols;
  const rowPitch = ROW_PITCH_MM * MM;
  const qrSide = Math.min(QR_SIDE_MM * MM, cellWidth - 2 * MM);
  const firstQrTop = pageHeight - FIRST_QR_TOP_MM * MM;
  const usableHeight = (297 - FIRST_QR_TOP_MM - MARGIN_BOTTOM_MM - QR_SIDE_MM - FOOTER_DEPTH_MM) * MM;
  const rows = Math.max(1, Math.floor(usableHeight / rowPitch) + 1);
  const perPage = cols * rows;
  const emojiSide = EMOJI_SIDE_MM * MM;
  const emojiGap = EMOJI_GAP_MM * MM;
  const maxTextWidth = cellWidth - emojiSide - emojiGap - 2 * MM;

  let page = pdfDoc.addPage(PageSizes.A4);
  const qrImageCache = new Map<string, Awaited<ReturnType<typeof pdfDoc.embedPng>>>();

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const indexOnPage = i % perPage;
    if (i > 0 && indexOnPage === 0) {
      page = pdfDoc.addPage(PageSizes.A4);
    }
    const row = Math.floor(indexOnPage / cols);
    const col = indexOnPage % cols;
    const centerX = marginLeft + col * cellWidth + cellWidth / 2;
    const qrBottom = firstQrTop - row * rowPitch - qrSide;

    let qrImage = qrImageCache.get(entry.url);
    if (!qrImage) {
      const qrPngBytes = await QRCode.toBuffer(entry.url, {
        type: "png",
        // Same as the original labels: error correction M, 2-module quiet zone.
        errorCorrectionLevel: "M",
        margin: 2,
        width: 400,
      });
      qrImage = await pdfDoc.embedPng(qrPngBytes);
      qrImageCache.set(entry.url, qrImage);
    }
    page.drawImage(qrImage, { x: centerX - qrSide / 2, y: qrBottom, width: qrSide, height: qrSide });

    // "🛠️ luisriverag" (or "🛠️ <name> · luisriverag" with showNames). A long
    // name is shortened before the branding so the branding stays visible.
    const name = options.showNames ? entry.caption.trim() : "";
    const suffix = name && branding ? ` · ${branding}` : branding;
    const footer = name
      ? truncateToWidth(name, font, FOOTER_FONT_SIZE, Math.max(0, maxTextWidth - font.widthOfTextAtSize(suffix, FOOTER_FONT_SIZE))) + suffix
      : truncateToWidth(suffix, font, FOOTER_FONT_SIZE, maxTextWidth);
    const textWidth = footer ? font.widthOfTextAtSize(footer, FOOTER_FONT_SIZE) : 0;
    const groupWidth = emojiSide + (footer ? emojiGap + textWidth : 0);
    const startX = centerX - groupWidth / 2;

    page.drawImage(emoji, {
      x: startX,
      y: qrBottom - EMOJI_BOTTOM_BELOW_QR_PT,
      width: emojiSide,
      height: emojiSide,
    });
    if (footer) {
      page.drawText(footer, {
        x: startX + emojiSide + emojiGap,
        y: qrBottom - TEXT_BASELINE_BELOW_QR_PT,
        size: FOOTER_FONT_SIZE,
        font,
        color: rgb(0, 0, 0),
      });
    }
  }

  return pdfDoc.save();
}
