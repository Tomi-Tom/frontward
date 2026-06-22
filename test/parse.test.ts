import { describe, it, expect } from "vitest";
import { parseFrontMatter, classifyValue } from "../src/parse.js";

describe("parseFrontMatter", () => {
  it("extracts top-level YAML keys with kinds", () => {
    const p = parseFrontMatter(`---
title: Hello World
date: 2021-01-05
draft: false
views: 42
tags: [a, b]
---
body`);
    expect(p.format).toBe("yaml");
    expect([...p.fields.keys()].sort()).toEqual(["date", "draft", "tags", "title", "views"]);
    expect(p.fields.get("title")!.kind).toBe("string");
    expect(p.fields.get("date")!.kind).toBe("date");
    expect(p.fields.get("draft")!.kind).toBe("bool");
    expect(p.fields.get("views")!.kind).toBe("number");
    expect(p.fields.get("tags")!.kind).toBe("list");
  });

  it("ignores nested keys and list items (only top level)", () => {
    const p = parseFrontMatter(`---
author:
  name: Jane
  social: x
tags:
  - one
  - two
---`);
    expect([...p.fields.keys()].sort()).toEqual(["author", "tags"]);
    expect(p.fields.get("author")!.kind).toBe("map");
    expect(p.fields.get("tags")!.kind).toBe("list");
  });

  it("detects duplicate top-level keys", () => {
    const p = parseFrontMatter(`---
title: A
title: B
---`);
    expect(p.duplicateKeys).toEqual(["title"]);
  });

  it("reports an unterminated block", () => {
    const p = parseFrontMatter(`---\ntitle: x\nbody without close`);
    expect(p.error).toMatch(/unterminated/);
  });

  it("returns format none when there is no front-matter", () => {
    expect(parseFrontMatter("# Just a heading\n").format).toBe("none");
  });

  it("parses TOML front-matter", () => {
    const p = parseFrontMatter(`+++
title = "Hello"
weight = 3
+++`);
    expect(p.format).toBe("toml");
    expect(p.fields.get("title")!.kind).toBe("string");
    expect(p.fields.get("weight")!.kind).toBe("number");
  });

  it("strips inline comments from scalar values", () => {
    const p = parseFrontMatter(`---\nlayout: post # the layout\n---`);
    expect(p.fields.get("layout")!.raw).toBe("post");
  });

  it("handles a leading UTF-8 BOM", () => {
    const p = parseFrontMatter("\uFEFF---\ntitle: Hi\n---\nbody");
    expect(p.format).toBe("yaml");
    expect(p.fields.has("title")).toBe(true);
  });

  it("parses quoted top-level keys", () => {
    const p = parseFrontMatter(`---\n"my-key": value\n'other': 3\n---`);
    expect(p.fields.has("my-key")).toBe(true);
    expect(p.fields.has("other")).toBe(true);
  });

  it("does not strip a # inside a list value as a comment", () => {
    const p = parseFrontMatter(`---\ntags: [c#, f#]\n---`);
    expect(p.fields.get("tags")!.raw).toBe("[c#, f#]");
  });

  it("classifies values", () => {
    expect(classifyValue("2021-01-05")).toBe("date");
    expect(classifyValue("2021/01/05")).toBe("date");
    expect(classifyValue("true")).toBe("bool");
    expect(classifyValue("-3.5")).toBe("number");
    expect(classifyValue('"hi"')).toBe("string");
    expect(classifyValue("")).toBe("empty");
    expect(classifyValue("[1, 2]")).toBe("list");
  });
});
