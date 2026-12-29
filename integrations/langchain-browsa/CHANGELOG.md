# Changelog

Published on PyPI: **0.1.1** (`pip index versions langchain-browsa`). 0.2.0 below is in this repository and not on PyPI yet.

## 0.2.0 (unreleased: not on PyPI)

- The docstrings and README state the current prices: $0.001 a page, $0.005 when a browser on a residential address read it, data included.
- Calls send `langchain-browsa/<version>` after the SDK's own User-Agent (with a `browsa` SDK that has `user_agent_suffix`; an older one gets the plain call).

## 0.1.1 (2026-11-22)

- Packaging only: the licence is declared in the form PyPI's `license` field reads (`license = {text = "MIT"}` and the `License :: OSI Approved :: MIT License` classifier), so the project page and the JSON API show MIT. 0.1.0 declared it as an SPDX expression only, which left that field empty. The code is the same as 0.1.0.
- A Changelog link in the project metadata.

## 0.1.0 (2026-11-16)

First version: `BrowsaToolkit`, the task, scrape, extract, screenshot and crawl tools, and `BrowsaLoader`.
