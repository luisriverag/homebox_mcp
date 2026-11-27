import assert from "node:assert/strict";
import { test } from "node:test";
import { HomeboxApiError, homebox } from "../src/homebox/client.js";
import { labelTools } from "../src/tools/labels.js";
import { isToolContentResult } from "../src/tools/types.js";

function tool(name: string) {
  const found = labelTools.find((t) => t.name === name);
  assert.ok(found, `tool ${name} not found`);
  return found!;
}

test("labels_generate_qr_sheet resolves ids, renders a PDF, and reports a count", async () => {
  const original = homebox.get.bind(homebox);
  homebox.get = (async (path: string) => {
    if (path === "/v1/entities/item-1") return { id: "item-1", name: "Drill", entityType: { isLocation: false } };
    throw new Error(`Unexpected GET ${path}`);
  }) as typeof homebox.get;

  try {
    const result = await tool("labels_generate_qr_sheet").handler({
      itemIds: ["item-1"],
      urls: ["https://example.com/location/loc-2"],
    });
    assert.ok(isToolContentResult(result));
    const content = result as any;
    assert.equal(content.value.labelCount, 2);
    assert.equal(content.binaries.length, 1);
    assert.equal(content.binaries[0].mimeType, "application/pdf");
    const pdfHeader = Buffer.from(content.binaries[0].data, "base64").subarray(0, 5).toString("ascii");
    assert.equal(pdfHeader, "%PDF-");
  } finally {
    homebox.get = original;
  }
});

test("labels_generate_qr_sheet rejects a call with no items/locations/urls", async () => {
  await assert.rejects(
    () => tool("labels_generate_qr_sheet").handler({}),
    /Provide at least one/,
  );
});

test("labels_generate_qr_sheet skips a deleted id and still renders the rest", async () => {
  const original = homebox.get.bind(homebox);
  homebox.get = (async (path: string) => {
    if (path === "/v1/entities/item-1") return { id: "item-1", name: "Drill", entityType: { isLocation: false } };
    if (path === "/v1/entities/gone") throw new HomeboxApiError(404, path, { error: "not found" });
    throw new Error(`Unexpected GET ${path}`);
  }) as typeof homebox.get;

  try {
    const result = await tool("labels_generate_qr_sheet").handler({
      itemIds: ["item-1", "gone"],
    });
    assert.ok(isToolContentResult(result));
    const content = result as any;
    assert.equal(content.value.labelCount, 1);
    assert.deepEqual(content.value.skippedNotFound, ["gone"]);
  } finally {
    homebox.get = original;
  }
});

test("labels_generate_qr_sheet names a single-item PDF after the item", async () => {
  const original = homebox.get.bind(homebox);
  homebox.get = (async (path: string) => {
    if (path === "/v1/entities/item-1") return { id: "item-1", name: "Taladro Bosch / 18V", entityType: { isLocation: false } };
    throw new Error(`Unexpected GET ${path}`);
  }) as typeof homebox.get;

  try {
    const result = (await tool("labels_generate_qr_sheet").handler({ itemIds: ["item-1"] })) as any;
    assert.equal(result.binaries[0].uri, "homebox-mcp://labels/Taladro-Bosch-18V-qr.pdf");
  } finally {
    homebox.get = original;
  }
});

test("labels_generate_qr_sheet labels location contents and tagged items, once each", async () => {
  const original = homebox.get.bind(homebox);
  const calls: Array<{ path: string; query?: any }> = [];
  homebox.get = (async (path: string, query?: any) => {
    calls.push({ path, query });
    if (path === "/v1/entities/garage") return { id: "garage", name: "Garage", entityType: { isLocation: true } };
    if (path === "/v1/tags") return [{ id: "tag-tools", name: "Tools" }];
    if (path === "/v1/entities" && query?.parentIds) {
      if (query.parentIds.includes("garage") && query.page === 1) {
        return { items: [
          { id: "drill", name: "Drill", entityType: { isLocation: false } },
          { id: "shelf", name: "Shelf", entityType: { isLocation: true } },
        ] };
      }
      if (query.parentIds.includes("shelf") && query.page === 1) {
        return { items: [{ id: "saw", name: "Saw", entityType: { isLocation: false } }] };
      }
      return { items: [] };
    }
    if (path === "/v1/entities" && query?.tags) {
      assert.deepEqual(query.tags, ["tag-tools"]);
      return { items: [
        { id: "drill", name: "Drill", entityType: { isLocation: false } },
        { id: "hammer", name: "Hammer", entityType: { isLocation: false } },
        { id: "toolbox-loc", name: "Toolbox", entityType: { isLocation: true } },
      ] };
    }
    throw new Error(`Unexpected GET ${path}`);
  }) as typeof homebox.get;

  try {
    const content = (await tool("labels_generate_qr_sheet").handler({
      itemsInLocationIds: ["garage"],
      tagNames: ["tools", "nonexistent"],
    })) as any;
    // drill + saw (nested shelf) from the garage; hammer from the tag; drill not repeated;
    // locations themselves (shelf, toolbox) are not labelled.
    assert.equal(content.value.labelCount, 3);
    assert.deepEqual(content.value.itemsFromLocations, { garage: 2 });
    assert.deepEqual(content.value.itemsFromTags, { "tag-tools": 2 });
    assert.deepEqual(content.value.unknownTagNames, ["nonexistent"]);
    assert.equal(calls.filter((call) => call.path === "/v1/tags").length, 1);
  } finally {
    homebox.get = original;
  }
});

test("labels_generate_qr_sheet explains an empty selection", async () => {
  const original = homebox.get.bind(homebox);
  homebox.get = (async (path: string) => {
    if (path === "/v1/tags") return [];
    throw new Error(`Unexpected GET ${path}`);
  }) as typeof homebox.get;
  try {
    await assert.rejects(
      () => tool("labels_generate_qr_sheet").handler({ tagNames: ["nope"] }),
      /Nothing to label \(unknown tags: nope; the given locations\/tags contain no items\)/,
    );
  } finally {
    homebox.get = original;
  }
});

test("labels_generate_qr_sheet offers no way to print names or change the branding per call", () => {
  const shape = (tool("labels_generate_qr_sheet") as any).shape ?? {};
  assert.equal("showNames" in shape, false);
  assert.equal("brandingText" in shape, false);
});
