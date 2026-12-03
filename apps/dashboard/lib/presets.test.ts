import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PRESETS, fitLayout, layoutFor, type GridItem, type PresetId } from "./presets.ts";

function geometry(items: GridItem[]) {
  return [...items]
    .sort((a, b) => a.i.localeCompare(b.i))
    .map((item) => [item.i, item.x, item.y, item.w, item.h]);
}

function overlaps(left: GridItem, right: GridItem) {
  return left.x < right.x + right.w && left.x + left.w > right.x && left.y < right.y + right.h && left.y + left.h > right.y;
}

function assertPacked(items: GridItem[], ids: string[]) {
  assert.deepEqual(items.map((item) => item.i).sort(), [...ids].sort());
  for (const item of items) {
    assert.ok(item.x >= 0 && item.y >= 0, `${item.i} origin`);
    assert.ok(item.x + item.w <= 12, `${item.i} width`);
    assert.ok(item.y + item.h <= 12, `${item.i} stays inside the row budget`);
    assert.ok(item.h >= (item.minH ?? 2) && item.w >= (item.minW ?? 2), `${item.i} keeps its minimum size`);
  }
  for (let index = 0; index < items.length; index += 1) {
    for (let other = index + 1; other < items.length; other += 1) {
      assert.equal(overlaps(items[index]!, items[other]!), false, `${items[index]!.i} overlaps ${items[other]!.i}`);
    }
  }
}

describe("fitLayout", () => {
  it("leaves each preset's visible packing unchanged", () => {
    for (const id of Object.keys(PRESETS) as PresetId[]) {
      const visible = layoutFor(id, PRESETS[id].visible);
      const fitted = fitLayout(visible);
      assert.deepEqual(geometry(fitted), geometry(visible), id);
      assert.deepEqual(geometry(fitLayout(fitted)), geometry(fitted), `${id} idempotent`);
    }
  });

  it("pulls a panel back when a downward drag pushes it past the last row", () => {
    const strategy = layoutFor("strategy", PRESETS.strategy.visible);
    const dragged = strategy.map((item) => {
      if (item.i === "stints") return { ...item, y: 4 };
      if (item.i === "standings") return { ...item, y: 12 };
      return item;
    });
    const fitted = fitLayout(dragged);
    assertPacked(fitted, PRESETS.strategy.visible);
    assert.deepEqual(geometry(fitLayout(fitted)), geometry(fitted));
    const standings = fitted.find((item) => item.i === "standings");
    const stints = fitted.find((item) => item.i === "stints");
    assert.equal(standings?.h, 4);
    assert.equal(stints?.h, 8);
  });

  it("keeps Focus on screen when Stints is dragged into its column", () => {
    const strategy = layoutFor("strategy", PRESETS.strategy.visible);
    const dragged = strategy.map((item) => {
      if (item.i === "stints") return { ...item, x: 8, y: 0 };
      if (item.i === "control") return { ...item, y: 8 };
      if (item.i === "focus") return { ...item, y: 14 };
      return item;
    });
    const fitted = fitLayout(dragged);
    assertPacked(fitted, PRESETS.strategy.visible);
    assert.deepEqual(geometry(fitLayout(fitted)), geometry(fitted));
    for (const id of ["focus", "stints", "control"]) {
      const panel = fitted.find((item) => item.i === id);
      assert.ok(panel && panel.y + panel.h <= 12, id);
    }
  });

  it("does not grow a panel into a neighbour that would leave the grid", () => {
    const strategy = layoutFor("strategy", PRESETS.strategy.visible);
    const resized = strategy.map((item) => {
      if (item.i === "stints") return { ...item, h: 10 };
      if (item.i === "standings") return { ...item, y: 10 };
      return item;
    });
    const fitted = fitLayout(resized);
    assertPacked(fitted, PRESETS.strategy.visible);
    const stints = fitted.find((item) => item.i === "stints");
    const standings = fitted.find((item) => item.i === "standings");
    assert.ok(stints && standings);
    assert.ok(stints.h + standings.h <= 12);
  });
});
