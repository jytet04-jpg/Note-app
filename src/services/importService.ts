import { ChecklistItem, Note, NoteType } from '../types/models';

export function parseContentToNotes(
  content: string,
  fileName: string,
  targetNotebookName = 'Imported Notes'
): Partial<Note>[] {
  const extension = fileName.split('.').pop()?.toLowerCase() || '';

  if (extension === 'enex' || content.includes('<en-export')) {
    return parseEnexNotes(content, targetNotebookName);
  }
  if (
    extension === 'json' ||
    content.trim().startsWith('{') ||
    content.trim().startsWith('[')
  ) {
    return parseJsonNotes(content, targetNotebookName);
  }
  if (extension === 'md' || extension === 'markdown') {
    return [parseMarkdownNote(content, fileName, targetNotebookName)];
  }
  if (extension === 'html' || extension === 'htm') {
    return [parseHtmlNote(content, fileName, targetNotebookName)];
  }
  return [parsePlainTextNote(content, fileName, targetNotebookName)];
}

export function parseMarkdownNote(
  rawContent: string,
  fileName: string,
  targetNotebookName: string
): Partial<Note> {
  let cleanTitle: string | null = null;
  let tagsCsv = 'Markdown, Imported';
  let bodyContent = rawContent;
  const checklistItems: ChecklistItem[] = [];

  if (rawContent.startsWith('---')) {
    const endIdx = rawContent.indexOf('---', 3);
    if (endIdx > 3) {
      const frontmatter = rawContent.slice(3, endIdx);
      bodyContent = rawContent.slice(endIdx + 3).trim();
      for (const line of frontmatter.split(/\r?\n/)) {
        const lower = line.toLowerCase();
        if (lower.startsWith('title:')) {
          cleanTitle = line
            .slice(line.indexOf(':') + 1)
            .trim()
            .replace(/^["']|["']$/g, '');
        } else if (lower.startsWith('tags:')) {
          const rawTags = line
            .slice(line.indexOf(':') + 1)
            .trim()
            .replace(/^\[|\]$/g, '');
          if (rawTags) {
            tagsCsv = `${tagsCsv}, ${rawTags}`;
          }
        }
      }
    }
  }

  const lines = bodyContent.split(/\r?\n/);

  if (!cleanTitle) {
    const firstH1 = lines.find((line) => line.trim().startsWith('# '));
    if (firstH1) {
      cleanTitle = firstH1.trim().replace(/^#+\s*/, '').trim();
    }
  }

  const fallbackTitle = fileName
    .replace(/\.[^/.]+$/, '')
    .replace(/[_-]/g, ' ')
    .trim();

  const finalTitle = cleanTitle && cleanTitle.length > 0 ? cleanTitle : fallbackTitle || 'Imported Markdown';

  let noteType: NoteType = 'TEXT';
  for (const line of lines) {
    const trimmed = line.trim();
    if (
      trimmed.startsWith('- [ ]') ||
      trimmed.startsWith('- [x]') ||
      trimmed.startsWith('- [X]')
    ) {
      const isChecked = trimmed.toLowerCase().includes('[x]');
      const itemText = trimmed.slice(5).trim();
      if (itemText) {
        checklistItems.push({
          id: crypto.randomUUID(),
          text: itemText,
          isChecked,
          indentLevel: 0,
        });
      }
    }
  }

  let checklistJson = '[]';
  if (checklistItems.length > 0) {
    noteType = 'CHECKLIST';
    checklistJson = JSON.stringify(checklistItems);
  }

  const now = Date.now();
  return {
    title: finalTitle,
    content: bodyContent,
    type: noteType,
    notebookName: targetNotebookName,
    tagsCsv,
    checklistJson,
    createdTimestamp: now,
    updatedTimestamp: now,
  };
}

export function parsePlainTextNote(
  rawContent: string,
  fileName: string,
  targetNotebookName: string
): Partial<Note> {
  const nonBlankLines = rawContent.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const extractedTitle =
    nonBlankLines[0]?.trim().slice(0, 60) ||
    fileName.replace(/\.[^/.]+$/, '').replace(/_/g, ' ').trim() ||
    'Imported Text Note';

  const now = Date.now();
  return {
    title: extractedTitle,
    content: rawContent,
    type: 'TEXT',
    notebookName: targetNotebookName,
    tagsCsv: 'TXT, Imported',
    createdTimestamp: now,
    updatedTimestamp: now,
  };
}

export function parseHtmlNote(
  rawContent: string,
  fileName: string,
  targetNotebookName: string
): Partial<Note> {
  const titleMatch = rawContent.match(/<title>(.*?)<\/title>/is);
  const extractedTitle =
    titleMatch?.[1]?.trim() ||
    fileName.replace(/\.[^/.]+$/, '').replace(/_/g, ' ').trim() ||
    'Imported HTML Note';

  const plainBody = rawContent
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]*>/g, '')
    .trim();

  const now = Date.now();
  return {
    title: extractedTitle,
    content: plainBody,
    type: 'TEXT',
    notebookName: targetNotebookName,
    tagsCsv: 'HTML, Imported',
    createdTimestamp: now,
    updatedTimestamp: now,
  };
}

export function parseEnexNotes(
  enexXml: string,
  targetNotebookName: string
): Partial<Note>[] {
  const notesList: Partial<Note>[] = [];
  const noteRegex = /<note>([\s\S]*?)<\/note>/gi;
  let match: RegExpExecArray | null;

  while ((match = noteRegex.exec(enexXml)) !== null) {
    const noteXml = match[1];
    const titleMatch = noteXml.match(/<title>([\s\S]*?)<\/title>/i);
    const title = titleMatch?.[1]?.trim() || 'Imported ENEX Note';

    const tags: string[] = [];
    const tagRegex = /<tag>([\s\S]*?)<\/tag>/gi;
    let tagMatch: RegExpExecArray | null;
    while ((tagMatch = tagRegex.exec(noteXml)) !== null) {
      const t = tagMatch[1].trim();
      if (t) tags.push(t);
    }
    const tagsCsv = tags.length > 0 ? `Evernote, ${tags.join(', ')}` : 'Evernote, Imported';

    const contentMatch = noteXml.match(/<content>([\s\S]*?)<\/content>/i);
    const rawContent = contentMatch?.[1] || '';
    const cleanContent = rawContent
      .replace(/<!\[CDATA\[/g, '')
      .replace(/\]\]>/g, '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>/gi, '\n\n')
      .replace(/<[^>]*>/g, '')
      .trim();

    const now = Date.now();
    notesList.push({
      title,
      content: cleanContent,
      type: 'TEXT',
      notebookName: targetNotebookName,
      tagsCsv,
      createdTimestamp: now,
      updatedTimestamp: now,
    });
  }

  return notesList.length > 0
    ? notesList
    : [parsePlainTextNote(enexXml, 'Evernote_Note.txt', targetNotebookName)];
}

export function parseJsonNotes(
  jsonString: string,
  targetNotebookName: string
): Partial<Note>[] {
  try {
    const parsed = JSON.parse(jsonString.trim());
    if (Array.isArray(parsed)) {
      return parsed
        .filter((item) => item && typeof item === 'object')
        .map((item) => parseSingleJsonNote(item as Record<string, unknown>, targetNotebookName));
    }
    if (parsed && typeof parsed === 'object') {
      const record = parsed as Record<string, unknown>;
      if (Array.isArray(record.notes)) {
        return record.notes
          .filter((item) => item && typeof item === 'object')
          .map((item) => parseSingleJsonNote(item as Record<string, unknown>, targetNotebookName));
      }
      return [parseSingleJsonNote(record, targetNotebookName)];
    }
    return [];
  } catch {
    return [parsePlainTextNote(jsonString, 'Imported_JSON.txt', targetNotebookName)];
  }
}

function parseSingleJsonNote(
  obj: Record<string, unknown>,
  targetNotebookName: string
): Partial<Note> {
  const title =
    (typeof obj.title === 'string' && obj.title.trim()) ||
    (typeof obj.titleText === 'string' && obj.titleText.trim()) ||
    'Imported JSON Note';
  const content =
    (typeof obj.content === 'string' && obj.content) ||
    (typeof obj.textContent === 'string' && obj.textContent) ||
    '';

  const validTypes: NoteType[] = [
    'TEXT',
    'CHECKLIST',
    'PHOTO',
    'AUDIO',
    'SKETCH',
    'FILE',
    'SMART_CARD',
    'LINK_BOOKMARK',
    'CODE',
    'TABLE',
    'DOCUMENT_SCAN',
  ];
  const rawType = typeof obj.type === 'string' ? obj.type : 'TEXT';
  const noteType: NoteType = validTypes.includes(rawType as NoteType)
    ? (rawType as NoteType)
    : 'TEXT';

  const now = Date.now();
  return {
    title,
    content,
    type: noteType,
    notebookName: targetNotebookName,
    tagsCsv: typeof obj.tagsCsv === 'string' ? obj.tagsCsv : 'JSON, Imported',
    colorHex: typeof obj.colorHex === 'string' ? obj.colorHex : '#FFFFFF',
    checklistJson: typeof obj.checklistJson === 'string' ? obj.checklistJson : '[]',
    attachmentsJson: typeof obj.attachmentsJson === 'string' ? obj.attachmentsJson : '[]',
    sketchPath: typeof obj.sketchPath === 'string' ? obj.sketchPath : null,
    smartCardMetaJson: typeof obj.smartCardMetaJson === 'string' ? obj.smartCardMetaJson : null,
    tableDataJson: typeof obj.tableDataJson === 'string' ? obj.tableDataJson : null,
    fontName: typeof obj.fontName === 'string' ? obj.fontName : null,
    fontSizeSp: typeof obj.fontSizeSp === 'number' ? obj.fontSizeSp : null,
    isPinned: Boolean(obj.isPinned),
    isFavorite: Boolean(obj.isFavorite),
    createdTimestamp:
      typeof obj.createdTimestamp === 'number' ? obj.createdTimestamp : now,
    updatedTimestamp:
      typeof obj.updatedTimestamp === 'number' ? obj.updatedTimestamp : now,
  };
}

export function buildMigrationSampleMarkdown(
  sourceType: string,
  count: number
): string {
  const lines = [
    '# Imported Notes Summary',
    `Source: ${sourceType}`,
    `Date: ${new Date().toLocaleString()}`,
    '',
  ];
  for (let i = 1; i <= count; i++) {
    lines.push(`## Section Note ${i}`);
    lines.push(`- [ ] Task 1 for note ${i}`);
    lines.push(`- [x] Completed item for note ${i}`);
    lines.push(`Sample imported note content for entry ${i} from ${sourceType}.`);
    lines.push('');
  }
  return lines.join('\n');
}
