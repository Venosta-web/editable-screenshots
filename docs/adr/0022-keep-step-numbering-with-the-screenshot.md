# 22. Keep step numbering with the Screenshot

Date: 2026-12-16

## Status

Accepted

## Context

A setup guide might need steps 4–6 on its second Screenshot. A configuration reference can embed the
same image under another heading. Both notes and their exports show the numbers drawn on that one image.

## Decision

The Starting number belongs to the Screenshot. An author can set it directly or use **Continue from
previous screenshot** to take the next number once. A new heading resets the suggestion to 1.
There is no ongoing link between Screenshots.

Step markers count in order across the Frames of a Screenshot sequence. Inserting, deleting or reordering
a step renumbers the affected steps within that Screenshot. A Crop hides a step without changing its number.

## Consequences

Changing the order of embeds in one note leaves every saved image unchanged. After inserting a step,
the author checks the next Screenshot and any [Inserted Markdown](0019-leave-inserted-markdown-under-author-control.md).
For example, cropping step 5 out of steps 4–6 leaves 4 and 6 visible. The next suggested number is still 7.
