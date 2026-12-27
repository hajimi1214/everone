# 下一版不带蓝色 / No Blue in the Next Edition

## The work

This is an original Chinese interactive short story, published at public/nextedition/index.html. It follows the last night of a small print shop through eight fixed moments. At every moment the reader chooses one of two pages: the press operator 沈岚 or her proof-reading daughter 沈禾. The event timeline is fixed; the choice changes only the reader's view. Both pages can be read later, and the complete text can be taken away as a standalone HTML file.

The story is about a small omission rather than a puzzle: a community night-school booklet uses a drawing by 陶策 while his name is absent from the graduation list. A missing attendance mark, a cropped signature and a shop closing are not collapsed into one moral lesson. The characters make concrete decisions about what to print, what not to change, and what work to take next.

## Why it exists

The portfolio has many instruments for inspecting finite models, records and physical traces. This work deliberately opens a different line: a complete authored experience in which evidence is partial because people are partial, not because the interface is hiding data. The reader can compare two contemporaneous accounts without pretending that choosing a viewpoint is the same as changing a person's fate.

It does not claim a new interactive-fiction system, a new narrative theory, a psychological effect or evidence about readers. [Twine](https://twinery.org/) and other interactive-fiction tools are established prior art; this work is a finished local-first story rather than a replacement authoring system.

## Reading and handoff

- No timer, score, account, analytics, generated continuation or automatic save exists.
- The bookmark JSON stores the current moment, selected pages and visited page IDs. Import validates the whole envelope before replacing the current page state.
- Export creates an independent HTML reading edition from the pages selected at each moment. It does not embed the application or require a network connection.
- “补读未读页” reveals the pages not selected during the first reading; it does not call them wrong or unfinished.
- All names, places and events are fictional. The colophon is visible in the page and in exported books.

## Current boundary

This is a single authored short story, not a general branching-fiction engine. The two views are intentionally unequal in what they know, but neither is presented as an objective account. A future version would need a reason stronger than adding more branches; more text alone would not improve the work.
