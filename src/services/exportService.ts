import { jsPDF } from 'jspdf';
import JSZip from 'jszip';
import { ChecklistItem, ExportFormat, Note } from '../types/models';

export interface ExportOptions {
  notes: Note[];
  format: ExportFormat;
  filename: string;
  includeHeader: boolean;
  includeMetadata: boolean;
}

function formatDate(ts: number): string {
  return new Date(ts).toLocaleString();
}

function parseChecklist(json: string): ChecklistItem[] {
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function buildPlainText(notes: Note[], includeHeader: boolean, includeMetadata: boolean): string {
  const lines: string[] = [];
  if (includeHeader) {
    lines.push('=========================================');
    lines.push('         LS NOTES EXPORT COLLECTION      ');
    lines.push(` Export Date: ${new Date().toLocaleString()}`);
    lines.push(` Total Notes: ${notes.length}`);
    lines.push('=========================================');
    lines.push('');
  }

  notes.forEach((note, index) => {
    lines.push(`--- NOTE #${index + 1} ---`);
    lines.push(`Title: ${note.title || 'Untitled Note'}`);
    if (includeMetadata) {
      lines.push(`Created: ${formatDate(note.createdTimestamp)}`);
      lines.push(`Modified: ${formatDate(note.updatedTimestamp)}`);
      if (note.notebookName) lines.push(`Notebook: ${note.notebookName}`);
      if (note.tagsCsv) lines.push(`Tags: ${note.tagsCsv}`);
    }
    lines.push('-----------------------------------------');
    const checklist = parseChecklist(note.checklistJson);
    if (checklist.length > 0) {
      checklist.forEach((item) => {
        lines.push(`${'  '.repeat(item.indentLevel)}[${item.isChecked ? 'x' : ' '}] ${item.text}`);
      });
      lines.push('');
    }
    lines.push(note.content || '');
    lines.push('');
  });

  return lines.join('\n');
}

function buildMarkdownNote(note: Note, includeMetadata: boolean): string {
  const lines: string[] = [];
  if (includeMetadata) {
    lines.push('---');
    lines.push(`title: "${(note.title || 'Untitled Note').replace(/"/g, '\\"')}"`);
    lines.push(`notebook: "${note.notebookName || 'Uncategorized'}"`);
    if (note.tagsCsv) lines.push(`tags: [${note.tagsCsv}]`);
    lines.push(`created: "${new Date(note.createdTimestamp).toISOString()}"`);
    lines.push(`updated: "${new Date(note.updatedTimestamp).toISOString()}"`);
    lines.push('---');
    lines.push('');
  }
  lines.push(`# ${note.title || 'Untitled Note'}`);
  lines.push('');
  const checklist = parseChecklist(note.checklistJson);
  if (checklist.length > 0) {
    checklist.forEach((item) => {
      lines.push(`${'  '.repeat(item.indentLevel)}- [${item.isChecked ? 'x' : ' '}] ${item.text}`);
    });
    lines.push('');
  }
  if (note.content) {
    lines.push(note.content);
  }
  return lines.join('\n');
}

function buildHtmlDocument(notes: Note[], includeHeader: boolean, includeMetadata: boolean): string {
  const escapeHtml = (str: string) =>
    str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const cards = notes
    .map((note) => {
      const checklist = parseChecklist(note.checklistJson);
      const checklistHtml =
        checklist.length > 0
          ? `<ul>${checklist
              .map(
                (item) =>
                  `<li style="list-style:none;">${item.isChecked ? '☑' : '☐'} ${escapeHtml(item.text)}</li>`
              )
              .join('')}</ul>`
          : '';
      const metaHtml = includeMetadata
        ? `<p style="color:#6b6280;font-size:12px;">Notebook: ${escapeHtml(
            note.notebookName || 'Uncategorized'
          )} · Modified: ${escapeHtml(formatDate(note.updatedTimestamp))}${
            note.tagsCsv ? ` · Tags: ${escapeHtml(note.tagsCsv)}` : ''
          }</p>`
        : '';
      return `<article style="background:#ffffff;border:1px solid #e0d7f4;border-radius:12px;padding:20px;margin-bottom:16px;">
        <h2 style="margin:0 0 8px 0;color:#1c1833;">${escapeHtml(note.title || 'Untitled Note')}</h2>
        ${metaHtml}
        ${checklistHtml}
        <pre style="white-space:pre-wrap;font-family:inherit;line-height:1.6;color:#2c2542;">${escapeHtml(
          note.content || ''
        )}</pre>
      </article>`;
    })
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>LS Notes Export</title>
</head>
<body style="background:#f8f6fc;color:#1c1833;font-family:system-ui,-apple-system,sans-serif;max-width:860px;margin:40px auto;padding:0 20px;">
${
  includeHeader
    ? `<header style="margin-bottom:24px;border-bottom:1px solid #e0d7f4;padding-bottom:12px;">
         <h1 style="margin:0;color:#673ab7;">LS Notes Collection</h1>
         <p style="margin:4px 0 0 0;color:#4a4458;font-size:14px;">Exported on ${escapeHtml(
           new Date().toLocaleString()
         )} · ${notes.length} note(s)</p>
       </header>`
    : ''
}
${cards}
</body>
</html>`;
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function executeExport(options: ExportOptions): Promise<string> {
  const { notes, format, filename, includeHeader, includeMetadata } = options;
  const extMap: Record<ExportFormat, string> = {
    TXT: '.txt',
    PDF: '.pdf',
    JSON: '.json',
    MD: '.md',
    HTML: '.html',
    ZIP: '.zip',
  };
  const finalFilename = filename.endsWith(extMap[format])
    ? filename
    : `${filename}${extMap[format]}`;

  if (format === 'JSON') {
    const payload = notes.length === 1 ? notes[0] : { exportedAt: Date.now(), notes };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    triggerDownload(blob, finalFilename);
    return finalFilename;
  }

  if (format === 'TXT') {
    const text = buildPlainText(notes, includeHeader, includeMetadata);
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    triggerDownload(blob, finalFilename);
    return finalFilename;
  }

  if (format === 'MD') {
    const md = notes.map((n) => buildMarkdownNote(n, includeMetadata)).join('\n\n---\n\n');
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    triggerDownload(blob, finalFilename);
    return finalFilename;
  }

  if (format === 'HTML') {
    const html = buildHtmlDocument(notes, includeHeader, includeMetadata);
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    triggerDownload(blob, finalFilename);
    return finalFilename;
  }

  if (format === 'ZIP') {
    const zip = new JSZip();
    notes.forEach((note, idx) => {
      const safeName = (note.title || `note_${idx + 1}`).replace(/[^a-zA-Z0-9_-]/g, '_');
      zip.file(`${idx + 1}_${safeName}.md`, buildMarkdownNote(note, includeMetadata));
    });
    zip.file('ls_notes_backup.json', JSON.stringify({ exportedAt: Date.now(), notes }, null, 2));
    const blob = await zip.generateAsync({ type: 'blob' });
    triggerDownload(blob, finalFilename);
    return finalFilename;
  }

  // PDF using jsPDF
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 40;
  const maxWidth = pageWidth - margin * 2;
  let y = margin + 10;

  const ensureSpace = (height: number) => {
    if (y + height > pageHeight - margin) {
      doc.addPage();
      y = margin + 10;
    }
  };

  if (includeHeader) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(18);
    doc.text('LS Notes Collection', margin, y);
    y += 22;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(100);
    doc.text(`Exported on ${new Date().toLocaleString()} | Total notes: ${notes.length}`, margin, y);
    y += 14;
    doc.setDrawColor(210);
    doc.line(margin, y, pageWidth - margin, y);
    y += 18;
    doc.setTextColor(20);
  }

  notes.forEach((note, idx) => {
    ensureSpace(50);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.text(`${idx + 1}. ${note.title || 'Untitled Note'}`, margin, y);
    y += 16;

    if (includeMetadata) {
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(9);
      doc.setTextColor(110);
      const meta = [
        `Created: ${formatDate(note.createdTimestamp)}`,
        note.notebookName ? `Notebook: ${note.notebookName}` : '',
        note.tagsCsv ? `Tags: ${note.tagsCsv}` : '',
      ]
        .filter(Boolean)
        .join(' | ');
      const metaLines = doc.splitTextToSize(meta, maxWidth);
      metaLines.forEach((line: string) => {
        ensureSpace(14);
        doc.text(line, margin, y);
        y += 13;
      });
      doc.setTextColor(20);
      y += 4;
    }

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(11);
    const checklist = parseChecklist(note.checklistJson);
    const bodyText = [
      ...checklist.map((c) => `${'  '.repeat(c.indentLevel)}[${c.isChecked ? 'x' : ' '}] ${c.text}`),
      note.content || '',
    ]
      .filter(Boolean)
      .join('\n');

    const wrapped = doc.splitTextToSize(bodyText || '(No content)', maxWidth);
    wrapped.forEach((line: string) => {
      ensureSpace(15);
      doc.text(line, margin, y);
      y += 15;
    });

    y += 14;
    ensureSpace(20);
    doc.setDrawColor(230);
    doc.line(margin, y, pageWidth - margin, y);
    y += 18;
  });

  doc.save(finalFilename);
  return finalFilename;
}
