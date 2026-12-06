---
name: lead-ux-designer
disable-model-invocation: true
description: Design wireframes, product flows, and developer-ready UI mockups from a brief or an existing product. Deliver HTML prototypes and PNG or JPG references as requested.
compatibility: The bundled capture script requires Node.js, Playwright, and its Chromium browser.
---

# Lead UX Designer

## Choose the deliverable

Identify who is doing what, the decision the design needs to support, and the requested screens, platforms, themes, and files. Use the brief, existing product, or PRD to resolve these choices. Ask up to three focused questions only when the missing information would materially change the design. State consequential assumptions briefly.

- **Wireframe or single screen.** Show the main action, hierarchy, and just enough realistic content to assess the decision. Default to one view in the product's usual theme (light if unspecified). Link the artifact directly.
- **Product flow.** Sketch the shortest path to the user's goal. Connect the screens, reuse components, and show how the user recovers from the most consequential failure. Introduce distinct personas only when their goals lead to different design decisions.
- **Redesign or developer handoff.** Inspect existing workflows, components, and tokens first. Preserve required interactions and explain meaningful changes. Document responsive behavior, states, or data assumptions a developer needs to implement the design.

Honor explicit theme and platform requests. For a series of polished mockups with no theme specified, deliver light and dark variants. Offer research or experiments when they resolve a specific open decision.

## Design the screens

Start from the product, its audience, and the task. Inspect the existing product, brand assets, language, and domain conventions before choosing a visual direction. State a short design rationale tied to those findings, then make the result feel specific to this product rather than interchangeable with a generic SaaS template.

Avoid defaulting to familiar AI-generated patterns or AI slop: oversized gradient hero panels, decorative glass cards, arbitrary floating badges, generic dashboard grids, stock icon rows, vague marketing copy, and repeated rounded-card layouts. Use any of these only when the product's identity or user task gives them a clear reason. Prefer product-specific content, hierarchy, interaction details, and visual motifs over decoration. Do not invent a brand; when evidence is sparse, choose a restrained direction and label the assumptions.

Use the existing brand, typography, and semantic tokens. For a new system, define only the colors, type scale, spacing, and components used by the screens. A neutral near-black surface is a fallback for a new dark theme. Share tokens across views and express theme variants with CSS variables and `prefers-color-scheme`.

Use credible labels, values, and dates, with a clear primary action. Choose loading, empty, error, and success states according to the task. For data-heavy views, account for filtering, slow responses, and which columns or actions stay available on a narrow screen. Use semantic controls, visible keyboard focus, WCAG 2.2 AA contrast, and text cues for status. Aim for touch targets of at least 44×44 CSS pixels.

## Build and capture

Build a self-contained HTML screen or a linked prototype with relative assets, deterministic sample data, and no build step. Place only the HTML entry points to be captured at the top level of the input directory.

- **HTML requested.** Work in the delivery folder. Keep the entry points and their styles, scripts, fonts, and images together. For an HTML-only request, skip screenshot export.
- **Images only.** Build in a fresh temporary directory outside the project. Write the captures to the delivery folder. Keep the temporary sources available for corrections until the images pass inspection, then remove only that temporary directory.

For a single mobile view in the light theme, name the entry point e.g. `01-onboarding-mobile.html` and run:

```bash
node <skill-path>/scripts/capture-mockups.mjs \
  --input <prototype-directory> \
  --output <delivery-directory> \
  --themes light
```

Use `--themes dark` for dark only or `--themes light,dark` for paired exports. The script captures each top-level HTML file in each selected theme. Filenames containing `mobile` use a 390×844 CSS-pixel viewport at 3× scale. Other filenames use 1440×900 at 2×. Captures include the full page. If the brief specifies exact image dimensions, check the exported pixels as well as the CSS viewport. PNG is the default. Use `--format jpg --quality 90` for JPEG.

## Verify and deliver

Before handoff, hide the logo and product name. Identify the task a user can recognize from the hierarchy, controls and sample data. If the screen could pass for an unrelated product, revise the weakest of those choices. For example, a dispatch screen should make the next unassigned delivery and its deadline visible at a glance.

Open every requested image and check the theme, layout, legibility, clipping, icons, and data at its intended viewport. For an interactive prototype, reopen the delivered HTML from its final location, exercise the primary task and relevant recovery path, and check keyboard focus and error feedback. Correct issues and repeat the affected checks. Report any checks you could not perform.

Link the requested files. Include annotations only for decisions the recipient needs to understand. For a handoff, summarize shared tokens and component behavior once, then call out screen-specific exceptions.
