import { z } from "zod";
import { config } from "../config.js";
import {
  entityLabelEntry,
  generateLabelSheetPdf,
  itemsWithTag,
  labelSheetFilename,
  resolveEntityLabelEntries,
  urlLabelEntries,
  type LabelEntry,
} from "../homebox/labelSheet.js";
import { discoverDescendants } from "../homebox/subtree.js";
import { findTagIdsByName } from "../homebox/tagResolve.js";
import { defineTool, safeId, type ToolContentResult, type ToolDef } from "./types.js";

export const labelTools: ToolDef<any>[] = [
  defineTool({
    name: "labels_generate_qr_sheet",
    description:
      `Generate a printable A4 PDF of QR-code labels in the original label-sheet layout: 5 per row in 40 mm cells, each a QR code linking to the entity's Homebox web page with "🛠️ luisriverag" (LABEL_BRANDING_TEXT) under it. Use this whenever the user asks for the QR code or QR label of anything in Homebox -- one item (a single id in itemIds) or many at once -- rather than qrcode_generate, which only returns a bare image. Combine any of: itemIds and locationIds (labels for those entities themselves), itemsInLocationIds (every item inside those locations, including inside nested containers), tagIds/tagNames (every item carrying those tags), and raw urls. Look ids up first (items_list, locations_list, tags_list). Duplicates are printed once; at most ${config.maxBulkActionItems} labels (MAX_BULK_ACTION_ITEMS). Set showNames to also print each name. Returns the PDF as native MCP document content alongside a JSON summary.`,
    write: false,
    shape: {
      itemIds: z.array(safeId).max(500).optional().describe("Item UUIDs to include"),
      locationIds: z.array(safeId).max(500).optional().describe("Location UUIDs to label (the location itself)"),
      itemsInLocationIds: z
        .array(safeId)
        .max(50)
        .optional()
        .describe("Location (or container item) UUIDs whose contents to label, including nested items"),
      tagIds: z.array(safeId).max(50).optional().describe("Tag UUIDs: label every item carrying any of them"),
      tagNames: z
        .array(z.string().min(1).max(255))
        .max(50)
        .optional()
        .describe("Tag names (case-insensitive), used like tagIds; unknown names are reported, never created"),
      urls: z
        .array(z.string().url())
        .max(500)
        .optional()
        .describe("Raw Homebox web-UI URLs to include directly"),
      cols: z.number().int().min(1).max(10).optional().describe("Labels per row on the page. Default 5 (the original 40 mm cells)."),
      showNames: z.boolean().optional().describe("Also print each item/location name before the branding text. Default false, as in the original labels."),
      brandingText: z
        .string()
        .max(120)
        .optional()
        .describe('Text after the 🛠️, overriding LABEL_BRANDING_TEXT (default "luisriverag"); "" for none'),
    },
    handler: async ({
      itemIds = [],
      locationIds = [],
      itemsInLocationIds = [],
      tagIds = [],
      tagNames = [],
      urls = [],
      cols,
      showNames,
      brandingText,
    }) => {
      const maxLabels = config.maxBulkActionItems;
      const { entries: direct, notFound } = await resolveEntityLabelEntries([...itemIds, ...locationIds]);
      const collected: LabelEntry[] = [...direct];
      const fromLocations: Record<string, number> = {};
      const fromTags: Record<string, number> = {};
      let truncated = false;

      for (const locationId of itemsInLocationIds) {
        const { items, truncated: cut } = await discoverDescendants(locationId, maxLabels);
        const contents = items.filter((item) => item.id !== locationId);
        fromLocations[locationId] = contents.length;
        collected.push(...contents.map(entityLabelEntry));
        truncated ||= cut;
      }

      const { ids: namedTagIds, unknown: unknownTagNames } = tagNames.length
        ? await findTagIdsByName(tagNames)
        : { ids: [], unknown: [] };
      for (const tagId of [...new Set([...tagIds, ...namedTagIds])]) {
        const { items, truncated: cut } = await itemsWithTag(tagId, maxLabels);
        fromTags[tagId] = items.length;
        collected.push(...items.map(entityLabelEntry));
        truncated ||= cut;
      }

      collected.push(...urlLabelEntries(urls));

      const seen = new Set<string>();
      let entries = collected.filter((entry) => !seen.has(entry.url) && Boolean(seen.add(entry.url)));
      if (entries.length > maxLabels) {
        entries = entries.slice(0, maxLabels);
        truncated = true;
      }
      if (entries.length === 0) {
        const reasons = [
          notFound.length ? `ids not found: ${notFound.join(", ")}` : "",
          unknownTagNames.length ? `unknown tags: ${unknownTagNames.join(", ")}` : "",
          itemsInLocationIds.length || tagIds.length || tagNames.length ? "the given locations/tags contain no items" : "",
        ].filter(Boolean);
        throw new Error(
          reasons.length
            ? `Nothing to label (${reasons.join("; ")}).`
            : "Provide at least one of itemIds, locationIds, itemsInLocationIds, tagIds, tagNames, or urls.",
        );
      }

      const pdfBytes = await generateLabelSheetPdf(entries, { cols, brandingText, showNames });
      const result: ToolContentResult = {
        kind: "tool-content",
        value: {
          labelCount: entries.length,
          cols: cols ?? 5,
          sizeBytes: pdfBytes.byteLength,
          ...(Object.keys(fromLocations).length ? { itemsFromLocations: fromLocations } : {}),
          ...(Object.keys(fromTags).length ? { itemsFromTags: fromTags } : {}),
          ...(notFound.length > 0 ? { skippedNotFound: notFound } : {}),
          ...(unknownTagNames.length > 0 ? { unknownTagNames } : {}),
          ...(truncated ? { truncated: true, maxLabels } : {}),
        },
        binaries: [
          {
            kind: "binary",
            data: Buffer.from(pdfBytes).toString("base64"),
            mimeType: "application/pdf",
            uri: `homebox-mcp://labels/${labelSheetFilename(entries)}`,
          },
        ],
      };
      return result;
    },
  }),
];
