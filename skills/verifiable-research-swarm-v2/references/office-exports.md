# Professional Office & Document Exports

Rule: LLM outputs validated `OfficeDocumentPackage` JSON; client compiles deterministic files using `exceljs`, `docx`, `pptxgenjs`, `zod`, `file-saver`.

## Formats
- **Excel (`.xlsx`)**: Sheets — `Executive Summary`, `Claims Matrix` (Claim, Verdict, Support Type, Downgrade Reasons, Quote Match Score, Independent Roots, Audit Note; autofilter + frozen header + conditional colors), `Sources & Lineage` (clickable hyperlinks, cluster, root flag), `Recommendations`, `Risk Register`.
- **Word (`.docx`)**: Cover/title, BLUF Executive Summary, verdict/diversity bar, claims with badges + downgrade reasons + links, inference bridge boxes, recommendations table, appendix source list, page numbers/footer.
- **PowerPoint (`.pptx`)**: 16:9 deck — Title/Verdict, Executive Summary, Verification & Diversity, Key Claims & Audit, Evidence/Images, Recommendations, Next Steps, Sources Appendix + speaker notes.
- **PDF**: Print-to-PDF via dedicated `#printable-research-doc` with `@media print` CSS (more reliable than html2canvas + jsPDF on remote images).
- **Also**: Markdown `.md`, JSON `.json`, XML `.xml`, CSV matrix `.csv`.

## Safety
- Validate URLs (`https://` only), sanitize rendered Markdown/HTML (DOMPurify).
- Disable exports until run finishes and claims exist; graceful image fallback if remote image fails.
