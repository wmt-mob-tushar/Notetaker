import { describe, expect, test } from "bun:test";
import { mdToHtml } from "../src/email.ts";

describe("mdToHtml (MOM block of the recap email)", () => {
  test("a heading and the text under it stay separate", () => {
    const h = mdToHtml("## Meeting\nWMT Cadence Demo Sync");
    expect(h).toContain(">Meeting</h4>");
    expect(h).toContain('<p style="margin:6px 0">WMT Cadence Demo Sync</p>');
  });

  test("tables render as tables, without the separator row or raw pipes", () => {
    const h = mdToHtml("## Action items\n| # | Action | Owner |\n|---|--------|:-----:|\n| 1 | Onboarding guide | Yash |\n| 2 | Test **Gujarati** | QA team |");
    expect(h).toContain("<table");
    expect(h).toContain("<th style=\"padding:6px 8px\">Owner</th>");
    expect(h).toContain(">Onboarding guide</td>");
    expect(h).toContain("Test <b>Gujarati</b>");
    expect(h).not.toContain("|");
    expect(h).not.toContain("---");
  });

  test("bullet and numbered lists", () => {
    const h = mdToHtml("- one\n- two\n\n1. first\n2. second");
    expect(h).toContain("<ul style=\"margin:6px 0;padding-left:20px\"><li>one</li><li>two</li></ul>");
    expect(h).toContain("<ol style=\"margin:6px 0;padding-left:20px\"><li>first</li><li>second</li></ol>");
  });

  test("escapes HTML from the notes", () => {
    const h = mdToHtml("Hi <script>alert(1)</script>\n| <img src=x onerror=1> | b |\n|---|---|\n| c | d |");
    expect(h).not.toContain("<script>");
    expect(h).not.toContain("<img");
    expect(h).toContain("&lt;script&gt;");
  });
});
