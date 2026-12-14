import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import {
  AppSettings,
  DeleteNotebookAction,
  FilterState,
  NavSection,
  Note,
  Notebook,
  NoteHistory,
  NoteSortOrder,
  NoteType,
  Tag,
} from '../types/models';
import {
  appendHistorySnapshot,
  DatabaseState,
  deleteNotebookWithActionInState,
  loadDatabaseState,
  loadSettings,
  purgeOldTrashFromState,
  saveDatabaseState,
  saveSettings,
  sortNotesList,
} from '../services/notesRepository';
import {
  buildMigrationSampleMarkdown,
  parseContentToNotes,
} from '../services/importService';

interface NotesContextValue {
  settings: AppSettings;
  isDarkTheme: boolean;
  currentSection: NavSection;
  filterState: FilterState;
  isPrivateSafeUnlocked: boolean;
  allNotebooks: Notebook[];
  allTags: Tag[];
  rawNotes: Note[];
  filteredNotes: Note[];
  pinnedNotes: Note[];
  recentNotes: Note[];
  privateNotes: Note[];
  trashNotes: Note[];
  archivedNotes: Note[];
  toastMessage: string | null;
  dismissToast: () => void;
  emitToast: (message: string) => void;
  selectSection: (section: NavSection) => void;
  updateSearchQuery: (query: string) => void;
  setNotebookFilter: (notebookId: number | null) => void;
  setTagFilter: (tag: string | null) => void;
  setTypeFilter: (type: NoteType | null) => void;
  setSortOrder: (sortOrder: NoteSortOrder) => void;
  toggleViewMode: () => void;
  getNoteById: (id: number) => Note | undefined;
  saveNote: (note: Partial<Note> & { id?: number }) => number;
  togglePinNote: (noteId: number) => void;
  toggleFavoriteNote: (noteId: number) => void;
  moveNoteToTrash: (noteId: number) => void;
  restoreNoteFromTrash: (noteId: number) => void;
  deleteNotePermanently: (noteId: number) => void;
  emptyTrash: () => void;
  duplicateNote: (noteId: number) => void;
  toggleArchiveNote: (noteId: number) => void;
  archiveNote: (noteId: number) => void;
  unarchiveNote: (noteId: number) => void;
  setNotePrivacy: (noteId: number, isPrivate: boolean) => void;
  createNotebook: (name: string, colorHex: string) => number;
  renameNotebook: (notebook: Notebook, newName: string, newColorHex: string) => void;
  moveNotebookUp: (notebook: Notebook) => void;
  moveNotebookDown: (notebook: Notebook) => void;
  deleteNotebookWithAction: (
    notebookId: number,
    action: DeleteNotebookAction,
    targetNotebookId?: number | null,
    targetNotebookName?: string
  ) => void;
  deleteNotebook: (notebook: Notebook) => void;
  createTag: (name: string, colorHex: string) => void;
  deleteTag: (tagId: number) => void;
  updateSettings: (newSettings: AppSettings) => void;
  setPrivateSafePasscode: (passcode: string) => void;
  unlockPrivateSafe: (passcode: string) => boolean;
  lockPrivateSafe: () => void;
  getHistoryForNote: (noteId: number) => NoteHistory[];
  revertNoteToHistory: (noteId: number, historyId: number) => Note | null;
  saveManualHistorySnapshot: (note: Partial<Note> & { id: number }, summary?: string) => void;
  importFiles: (files: FileList | File[], targetNotebookName?: string) => Promise<number>;
  importLocalNotes: (sourceType: string, targetNotebookName: string, count: number) => number;
  restoreFullBackupJson: (jsonString: string) => number;
}

const NotesContext = createContext<NotesContextValue | null>(null);

export function NotesProvider({ children }: { children: React.ReactNode }) {
  const [db, setDb] = useState<DatabaseState>(() => {
    const loaded = loadDatabaseState();
    return purgeOldTrashFromState(loaded, 30);
  });
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [currentSection, setCurrentSection] = useState<NavSection>('ALL_NOTES');
  const [filterState, setFilterState] = useState<FilterState>(() => ({
    searchQuery: '',
    selectedNotebookId: null,
    selectedTag: null,
    selectedType: null,
    viewMode: loadSettings().defaultNoteViewMode,
    sortOrder: { criteria: 'LAST_MODIFIED', direction: 'DESCENDING' },
  }));
  const [isPrivateSafeUnlocked, setIsPrivateSafeUnlocked] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() =>
    typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches
  );

  // Sync database state to localStorage
  useEffect(() => {
    saveDatabaseState(db);
  }, [db]);

  // Listen to OS color scheme
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemPrefersDark(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const isDarkTheme = useMemo(() => {
    if (settings.themeMode === 'DARK') return true;
    if (settings.themeMode === 'LIGHT') return false;
    return systemPrefersDark;
  }, [settings.themeMode, systemPrefersDark]);

  // Apply .dark class and accent CSS variable on root
  useEffect(() => {
    const root = document.documentElement;
    if (isDarkTheme) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    root.style.setProperty('--ls-accent', settings.accentColorHex || '#7C4DFF');
  }, [isDarkTheme, settings.accentColorHex]);

  // PrivateSafe auto-lock timer
  useEffect(() => {
    if (!isPrivateSafeUnlocked) return;
    const minutes = Math.max(1, settings.autoLockMinutes || 1);
    const timeoutMs = minutes * 60 * 1000;
    let timer = window.setTimeout(() => {
      setIsPrivateSafeUnlocked(false);
    }, timeoutMs);

    const resetTimer = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        setIsPrivateSafeUnlocked(false);
      }, timeoutMs);
    };

    window.addEventListener('pointerdown', resetTimer);
    window.addEventListener('keydown', resetTimer);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointerdown', resetTimer);
      window.removeEventListener('keydown', resetTimer);
    };
  }, [isPrivateSafeUnlocked, settings.autoLockMinutes]);

  const emitToast = useCallback((message: string) => {
    setToastMessage(message);
  }, []);

  const dismissToast = useCallback(() => {
    setToastMessage(null);
  }, []);

  useEffect(() => {
    if (!toastMessage) return;
    const id = window.setTimeout(() => setToastMessage(null), 3200);
    return () => window.clearTimeout(id);
  }, [toastMessage]);

  const allNotebooks = useMemo(
    () =>
      [...db.notebooks].sort((a, b) =>
        a.orderIndex !== b.orderIndex ? a.orderIndex - b.orderIndex : a.name.localeCompare(b.name)
      ),
    [db.notebooks]
  );

  const allTags = useMemo(
    () => [...db.tags].sort((a, b) => a.name.localeCompare(b.name)),
    [db.tags]
  );

  const rawNotes = useMemo(
    () =>
      sortNotesList(
        db.notes.filter((n) => !n.isInTrash && !n.isPrivate && !n.isArchived),
        { criteria: 'LAST_MODIFIED', direction: 'DESCENDING' }
      ),
    [db.notes]
  );

  const filteredNotes = useMemo(() => {
    const q = filterState.searchQuery.trim().toLowerCase();
    const filtered = rawNotes.filter((note) => {
      const matchesQuery =
        !q ||
        note.title.toLowerCase().includes(q) ||
        note.content.toLowerCase().includes(q) ||
        note.tagsCsv.toLowerCase().includes(q) ||
        note.notebookName.toLowerCase().includes(q);
      const matchesNotebook =
        filterState.selectedNotebookId === null ||
        note.notebookId === filterState.selectedNotebookId;
      const matchesTag =
        filterState.selectedTag === null ||
        note.tagsCsv
          .split(',')
          .map((t) => t.trim().toLowerCase())
          .includes(filterState.selectedTag.toLowerCase());
      const matchesType =
        filterState.selectedType === null || note.type === filterState.selectedType;
      return matchesQuery && matchesNotebook && matchesTag && matchesType;
    });
    return sortNotesList(filtered, filterState.sortOrder);
  }, [rawNotes, filterState]);

  const pinnedNotes = useMemo(
    () =>
      db.notes
        .filter((n) => !n.isInTrash && !n.isPrivate && !n.isArchived && n.isPinned)
        .sort((a, b) => b.updatedTimestamp - a.updatedTimestamp),
    [db.notes]
  );

  const recentNotes = useMemo(
    () =>
      db.notes
        .filter((n) => !n.isInTrash && !n.isPrivate && !n.isArchived)
        .sort((a, b) => b.updatedTimestamp - a.updatedTimestamp)
        .slice(0, 10),
    [db.notes]
  );

  const privateNotes = useMemo(
    () =>
      sortNotesList(
        db.notes.filter((n) => !n.isInTrash && n.isPrivate),
        { criteria: 'LAST_MODIFIED', direction: 'DESCENDING' }
      ),
    [db.notes]
  );

  const trashNotes = useMemo(
    () =>
      db.notes
        .filter((n) => n.isInTrash)
        .sort((a, b) => b.trashedTimestamp - a.trashedTimestamp),
    [db.notes]
  );

  const archivedNotes = useMemo(
    () =>
      db.notes
        .filter((n) => !n.isInTrash && !n.isPrivate && n.isArchived)
        .sort((a, b) => b.updatedTimestamp - a.updatedTimestamp),
    [db.notes]
  );

  const getNoteById = useCallback(
    (id: number) => db.notes.find((n) => n.id === id),
    [db.notes]
  );

  const saveNote = useCallback((noteInput: Partial<Note> & { id?: number }): number => {
    let savedId = noteInput.id || 0;
    setDb((prev) => {
      const now = Date.now();
      let nextState = prev;
      let finalNote: Note;

      if (!noteInput.id || noteInput.id === 0) {
        const newId = prev.nextId;
        savedId = newId;
        finalNote = {
          id: newId,
          title: noteInput.title ?? '',
          content: noteInput.content ?? '',
          type: noteInput.type ?? 'TEXT',
          notebookId: noteInput.notebookId ?? null,
          notebookName: noteInput.notebookName ?? 'Uncategorized',
          tagsCsv: noteInput.tagsCsv ?? '',
          colorHex: noteInput.colorHex ?? '#FFFFFF',
          isPinned: noteInput.isPinned ?? false,
          isFavorite: noteInput.isFavorite ?? false,
          isArchived: noteInput.isArchived ?? false,
          isPrivate: noteInput.isPrivate ?? false,
          isInTrash: noteInput.isInTrash ?? false,
          trashedTimestamp: noteInput.trashedTimestamp ?? 0,
          createdTimestamp: noteInput.createdTimestamp ?? now,
          updatedTimestamp: now,
          checklistJson: noteInput.checklistJson ?? '[]',
          attachmentsJson: noteInput.attachmentsJson ?? '[]',
          sketchPath: noteInput.sketchPath ?? null,
          smartCardMetaJson: noteInput.smartCardMetaJson ?? null,
          tableDataJson: noteInput.tableDataJson ?? null,
          fontName: noteInput.fontName ?? null,
          fontSizeSp: noteInput.fontSizeSp ?? null,
        };
        nextState = {
          ...prev,
          notes: [finalNote, ...prev.notes],
          nextId: newId + 1,
        };
      } else {
        const existing = prev.notes.find((n) => n.id === noteInput.id);
        if (!existing) return prev;
        finalNote = {
          ...existing,
          ...noteInput,
          id: existing.id,
          updatedTimestamp: now,
        };
        nextState = {
          ...prev,
          notes: prev.notes.map((n) => (n.id === existing.id ? finalNote : n)),
        };
      }

      if (finalNote.title.trim() || finalNote.content.trim() || finalNote.checklistJson !== '[]') {
        nextState = appendHistorySnapshot(
          nextState,
          finalNote,
          !noteInput.id || noteInput.id === 0 ? 'Created Note' : 'Saved Edits'
        );
      }

      // Sync any new tags in tagsCsv into tags table automatically if not present
      if (finalNote.tagsCsv.trim()) {
        const existingNames = new Set(nextState.tags.map((t) => t.name.toLowerCase()));
        let currentNextId = nextState.nextId;
        const addedTags: Tag[] = [];
        finalNote.tagsCsv.split(',').forEach((raw) => {
          const clean = raw.trim();
          if (clean && !existingNames.has(clean.toLowerCase())) {
            existingNames.add(clean.toLowerCase());
            addedTags.push({
              id: currentNextId++,
              name: clean,
              colorHex: '#FFB74D',
              noteCount: 1,
            });
          }
        });
        if (addedTags.length > 0) {
          nextState = {
            ...nextState,
            tags: [...nextState.tags, ...addedTags],
            nextId: currentNextId,
          };
        }
      }

      return nextState;
    });
    return savedId;
  }, []);

  const togglePinNote = useCallback(
    (noteId: number) => {
      setDb((prev) => ({
        ...prev,
        notes: prev.notes.map((n) =>
          n.id === noteId ? { ...n, isPinned: !n.isPinned } : n
        ),
      }));
      emitToast('Note pinned status updated');
    },
    [emitToast]
  );

  const toggleFavoriteNote = useCallback(
    (noteId: number) => {
      setDb((prev) => ({
        ...prev,
        notes: prev.notes.map((n) =>
          n.id === noteId ? { ...n, isFavorite: !n.isFavorite } : n
        ),
      }));
      emitToast('Note favorite status updated');
    },
    [emitToast]
  );

  const moveNoteToTrash = useCallback(
    (noteId: number) => {
      setDb((prev) => ({
        ...prev,
        notes: prev.notes.map((n) =>
          n.id === noteId
            ? { ...n, isInTrash: true, trashedTimestamp: Date.now() }
            : n
        ),
      }));
      emitToast('Note moved to Trash');
    },
    [emitToast]
  );

  const restoreNoteFromTrash = useCallback(
    (noteId: number) => {
      setDb((prev) => ({
        ...prev,
        notes: prev.notes.map((n) =>
          n.id === noteId ? { ...n, isInTrash: false, trashedTimestamp: 0 } : n
        ),
      }));
      emitToast('Note restored from Trash');
    },
    [emitToast]
  );

  const deleteNotePermanently = useCallback(
    (noteId: number) => {
      setDb((prev) => ({
        ...prev,
        notes: prev.notes.filter((n) => n.id !== noteId),
        history: prev.history.filter((h) => h.noteId !== noteId),
      }));
      emitToast('Note permanently deleted');
    },
    [emitToast]
  );

  const emptyTrash = useCallback(() => {
    setDb((prev) => {
      const trashedIds = new Set(prev.notes.filter((n) => n.isInTrash).map((n) => n.id));
      return {
        ...prev,
        notes: prev.notes.filter((n) => !n.isInTrash),
        history: prev.history.filter((h) => !trashedIds.has(h.noteId)),
      };
    });
    emitToast('Trash emptied');
  }, [emitToast]);

  const duplicateNote = useCallback(
    (noteId: number) => {
      setDb((prev) => {
        const original = prev.notes.find((n) => n.id === noteId);
        if (!original) return prev;
        const now = Date.now();
        const copy: Note = {
          ...original,
          id: prev.nextId,
          title: `${original.title || 'Untitled Note'} (Copy)`,
          createdTimestamp: now,
          updatedTimestamp: now,
        };
        return {
          ...prev,
          notes: [copy, ...prev.notes],
          nextId: prev.nextId + 1,
        };
      });
      emitToast('Note duplicated');
    },
    [emitToast]
  );

  const toggleArchiveNote = useCallback(
    (noteId: number) => {
      setDb((prev) => ({
        ...prev,
        notes: prev.notes.map((n) =>
          n.id === noteId
            ? {
                ...n,
                isArchived: !n.isArchived,
                isPinned: false,
                updatedTimestamp: Date.now(),
              }
            : n
        ),
      }));
      emitToast('Note archive status updated');
    },
    [emitToast]
  );

  const archiveNote = useCallback(
    (noteId: number) => {
      setDb((prev) => ({
        ...prev,
        notes: prev.notes.map((n) =>
          n.id === noteId
            ? { ...n, isArchived: true, isPinned: false, updatedTimestamp: Date.now() }
            : n
        ),
      }));
      emitToast('Note archived');
    },
    [emitToast]
  );

  const unarchiveNote = useCallback(
    (noteId: number) => {
      setDb((prev) => ({
        ...prev,
        notes: prev.notes.map((n) =>
          n.id === noteId
            ? { ...n, isArchived: false, updatedTimestamp: Date.now() }
            : n
        ),
      }));
      emitToast('Note unarchived');
    },
    [emitToast]
  );

  const setNotePrivacy = useCallback(
    (noteId: number, isPrivate: boolean) => {
      setDb((prev) => ({
        ...prev,
        notes: prev.notes.map((n) =>
          n.id === noteId
            ? { ...n, isPrivate, updatedTimestamp: Date.now() }
            : n
        ),
      }));
      emitToast(isPrivate ? 'Note moved to PrivateSafe' : 'Note removed from PrivateSafe');
    },
    [emitToast]
  );

  const createNotebook = useCallback(
    (name: string, colorHex: string): number => {
      let createdId = 0;
      setDb((prev) => {
        createdId = prev.nextId;
        const nb: Notebook = {
          id: createdId,
          name: name.trim(),
          colorHex,
          iconName: 'folder',
          coverStyle: 'abstract_gradient',
          orderIndex: prev.notebooks.length,
          createdTimestamp: Date.now(),
        };
        return {
          ...prev,
          notebooks: [...prev.notebooks, nb],
          nextId: createdId + 1,
        };
      });
      emitToast(`Notebook '${name.trim()}' created`);
      return createdId;
    },
    [emitToast]
  );

  const renameNotebook = useCallback(
    (notebook: Notebook, newName: string, newColorHex: string) => {
      if (!newName.trim()) return;
      const trimmed = newName.trim();
      setDb((prev) => ({
        ...prev,
        notebooks: prev.notebooks.map((nb) =>
          nb.id === notebook.id ? { ...nb, name: trimmed, colorHex: newColorHex } : nb
        ),
        notes: prev.notes.map((n) =>
          n.notebookId === notebook.id ? { ...n, notebookName: trimmed } : n
        ),
      }));
      emitToast(`Notebook updated to '${trimmed}'`);
    },
    [emitToast]
  );

  const moveNotebookUp = useCallback((notebook: Notebook) => {
    setDb((prev) => {
      const sorted = [...prev.notebooks].sort((a, b) => a.orderIndex - b.orderIndex);
      const idx = sorted.findIndex((n) => n.id === notebook.id);
      if (idx <= 0) return prev;
      const [moved] = sorted.splice(idx, 1);
      sorted.splice(idx - 1, 0, moved);
      return {
        ...prev,
        notebooks: sorted.map((nb, i) => ({ ...nb, orderIndex: i })),
      };
    });
  }, []);

  const moveNotebookDown = useCallback((notebook: Notebook) => {
    setDb((prev) => {
      const sorted = [...prev.notebooks].sort((a, b) => a.orderIndex - b.orderIndex);
      const idx = sorted.findIndex((n) => n.id === notebook.id);
      if (idx < 0 || idx >= sorted.length - 1) return prev;
      const [moved] = sorted.splice(idx, 1);
      sorted.splice(idx + 1, 0, moved);
      return {
        ...prev,
        notebooks: sorted.map((nb, i) => ({ ...nb, orderIndex: i })),
      };
    });
  }, []);

  const deleteNotebookWithAction = useCallback(
    (
      notebookId: number,
      action: DeleteNotebookAction,
      targetNotebookId: number | null = null,
      targetNotebookName = 'Uncategorized'
    ) => {
      setDb((prev) =>
        deleteNotebookWithActionInState(
          prev,
          notebookId,
          action,
          targetNotebookId,
          targetNotebookName
        )
      );
      setFilterState((prev) =>
        prev.selectedNotebookId === notebookId ? { ...prev, selectedNotebookId: null } : prev
      );
      emitToast('Notebook deleted successfully');
    },
    [emitToast]
  );

  const deleteNotebook = useCallback(
    (notebook: Notebook) => {
      deleteNotebookWithAction(notebook.id, 'MOVE_TO_UNCATEGORIZED');
    },
    [deleteNotebookWithAction]
  );

  const createTag = useCallback(
    (name: string, colorHex: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      setDb((prev) => {
        const exists = prev.tags.some(
          (t) => t.name.toLowerCase() === trimmed.toLowerCase()
        );
        if (exists) return prev;
        const newTag: Tag = {
          id: prev.nextId,
          name: trimmed,
          colorHex,
          noteCount: 0,
        };
        return {
          ...prev,
          tags: [...prev.tags, newTag],
          nextId: prev.nextId + 1,
        };
      });
      emitToast(`Tag '${trimmed}' created`);
    },
    [emitToast]
  );

  const deleteTag = useCallback(
    (tagId: number) => {
      setDb((prev) => {
        const target = prev.tags.find((t) => t.id === tagId);
        if (target && filterState.selectedTag === target.name) {
          setFilterState((f) => ({ ...f, selectedTag: null }));
        }
        return {
          ...prev,
          tags: prev.tags.filter((t) => t.id !== tagId),
        };
      });
      emitToast('Tag deleted');
    },
    [emitToast, filterState.selectedTag]
  );

  const updateSettings = useCallback(
    (newSettings: AppSettings) => {
      setSettings(newSettings);
      saveSettings(newSettings);
      emitToast('Settings updated');
    },
    [emitToast]
  );

  const setPrivateSafePasscode = useCallback(
    (passcode: string) => {
      setSettings((prev) => {
        const updated = { ...prev, privateSafePasscode: passcode };
        saveSettings(updated);
        return updated;
      });
      setIsPrivateSafeUnlocked(true);
      emitToast('PrivateSafe passcode set');
    },
    [emitToast]
  );

  const unlockPrivateSafe = useCallback(
    (passcode: string): boolean => {
      if (!settings.privateSafePasscode || passcode === settings.privateSafePasscode) {
        setIsPrivateSafeUnlocked(true);
        emitToast('PrivateSafe unlocked');
        return true;
      }
      emitToast('Incorrect PrivateSafe passcode');
      return false;
    },
    [emitToast, settings.privateSafePasscode]
  );

  const lockPrivateSafe = useCallback(() => {
    setIsPrivateSafeUnlocked(false);
    emitToast('PrivateSafe locked');
  }, [emitToast]);

  const getHistoryForNote = useCallback(
    (noteId: number) =>
      db.history
        .filter((h) => h.noteId === noteId)
        .sort((a, b) => b.timestamp - a.timestamp),
    [db.history]
  );

  const saveManualHistorySnapshot = useCallback(
    (noteInput: Partial<Note> & { id: number }, summary = 'Manual Snapshot') => {
      setDb((prev) => {
        const existing = prev.notes.find((n) => n.id === noteInput.id);
        const targetNote: Note = existing
          ? { ...existing, ...noteInput }
          : {
              id: noteInput.id,
              title: noteInput.title ?? '',
              content: noteInput.content ?? '',
              type: noteInput.type ?? 'TEXT',
              notebookId: null,
              notebookName: 'Uncategorized',
              tagsCsv: noteInput.tagsCsv ?? '',
              colorHex: noteInput.colorHex ?? '#FFFFFF',
              isPinned: false,
              isFavorite: false,
              isArchived: false,
              isPrivate: false,
              isInTrash: false,
              trashedTimestamp: 0,
              createdTimestamp: Date.now(),
              updatedTimestamp: Date.now(),
              checklistJson: noteInput.checklistJson ?? '[]',
              attachmentsJson: noteInput.attachmentsJson ?? '[]',
              sketchPath: null,
              smartCardMetaJson: null,
              tableDataJson: null,
              fontName: null,
              fontSizeSp: null,
            };
        const snapshotId = prev.nextId;
        const snapshot: NoteHistory = {
          id: snapshotId,
          noteId: targetNote.id,
          timestamp: Date.now(),
          title: targetNote.title,
          content: targetNote.content,
          checklistJson: targetNote.checklistJson,
          attachmentsJson: targetNote.attachmentsJson,
          tagsCsv: targetNote.tagsCsv,
          colorHex: targetNote.colorHex,
          fontName: targetNote.fontName,
          fontSizeSp: targetNote.fontSizeSp,
          changeSummary: summary,
        };
        return {
          ...prev,
          history: [snapshot, ...prev.history],
          nextId: snapshotId + 1,
        };
      });
      emitToast('Version snapshot saved');
    },
    [emitToast]
  );

  const revertNoteToHistory = useCallback(
    (noteId: number, historyId: number): Note | null => {
      let restoredResult: Note | null = null;
      setDb((prev) => {
        const currentNote = prev.notes.find((n) => n.id === noteId);
        const historyItem = prev.history.find((h) => h.id === historyId);
        if (!currentNote || !historyItem) return prev;

        const withBackup = appendHistorySnapshot(prev, currentNote, 'Pre-restore Backup');
        const restoredNote: Note = {
          ...currentNote,
          title: historyItem.title,
          content: historyItem.content,
          checklistJson: historyItem.checklistJson,
          attachmentsJson: historyItem.attachmentsJson,
          tagsCsv: historyItem.tagsCsv,
          colorHex: historyItem.colorHex,
          fontName: historyItem.fontName,
          fontSizeSp: historyItem.fontSizeSp,
          updatedTimestamp: Date.now(),
        };
        restoredResult = restoredNote;
        return {
          ...withBackup,
          notes: withBackup.notes.map((n) => (n.id === noteId ? restoredNote : n)),
        };
      });
      if (restoredResult) {
        emitToast('Restored version from history');
      }
      return restoredResult;
    },
    [emitToast]
  );

  const ingestParsedNotes = useCallback(
    (parsedNotes: Partial<Note>[], targetNotebookName: string): number => {
      if (parsedNotes.length === 0) return 0;
      setDb((prev) => {
        let nextState = prev;
        let notebook = nextState.notebooks.find(
          (nb) => nb.name.toLowerCase() === targetNotebookName.trim().toLowerCase()
        );
        let currentNextId = nextState.nextId;

        if (!notebook) {
          notebook = {
            id: currentNextId++,
            name: targetNotebookName.trim() || 'Imported Notes',
            colorHex: '#7C4DFF',
            iconName: 'folder',
            coverStyle: 'abstract_gradient',
            orderIndex: nextState.notebooks.length,
            createdTimestamp: Date.now(),
          };
          nextState = {
            ...nextState,
            notebooks: [...nextState.notebooks, notebook],
          };
        }

        const now = Date.now();
        const insertedNotes: Note[] = parsedNotes.map((p) => ({
          id: currentNextId++,
          title: p.title ?? 'Imported Note',
          content: p.content ?? '',
          type: p.type ?? 'TEXT',
          notebookId: notebook!.id,
          notebookName: notebook!.name,
          tagsCsv: p.tagsCsv ?? 'Imported',
          colorHex: p.colorHex ?? '#FFFFFF',
          isPinned: Boolean(p.isPinned),
          isFavorite: Boolean(p.isFavorite),
          isArchived: false,
          isPrivate: false,
          isInTrash: false,
          trashedTimestamp: 0,
          createdTimestamp: p.createdTimestamp || now,
          updatedTimestamp: p.updatedTimestamp || now,
          checklistJson: p.checklistJson ?? '[]',
          attachmentsJson: p.attachmentsJson ?? '[]',
          sketchPath: p.sketchPath ?? null,
          smartCardMetaJson: p.smartCardMetaJson ?? null,
          tableDataJson: p.tableDataJson ?? null,
          fontName: p.fontName ?? null,
          fontSizeSp: p.fontSizeSp ?? null,
        }));

        nextState = {
          ...nextState,
          notes: [...insertedNotes, ...nextState.notes],
          nextId: currentNextId,
        };

        for (const n of insertedNotes) {
          nextState = appendHistorySnapshot(nextState, n, 'Imported from file');
        }
        return nextState;
      });
      return parsedNotes.length;
    },
    []
  );

  const importFiles = useCallback(
    async (files: FileList | File[], targetNotebookName = 'Imported Notes'): Promise<number> => {
      const fileArray = Array.from(files);
      const allParsed: Partial<Note>[] = [];
      for (const file of fileArray) {
        const text = await file.text();
        const parsed = parseContentToNotes(text, file.name, targetNotebookName);
        allParsed.push(...parsed);
      }
      const count = ingestParsedNotes(allParsed, targetNotebookName);
      emitToast(`Imported ${count} note(s) across ${fileArray.length} file(s) offline`);
      return count;
    },
    [emitToast, ingestParsedNotes]
  );

  const importLocalNotes = useCallback(
    (sourceType: string, targetNotebookName: string, count: number): number => {
      const md = buildMigrationSampleMarkdown(sourceType, count);
      const parsed = parseContentToNotes(
        md,
        `Imported_${sourceType}.md`,
        targetNotebookName
      );
      const savedCount = ingestParsedNotes(parsed, targetNotebookName);
      emitToast(`Import completed: ${savedCount} note(s) added`);
      return savedCount;
    },
    [emitToast, ingestParsedNotes]
  );

  const restoreFullBackupJson = useCallback(
    (jsonString: string): number => {
      const parsed = parseContentToNotes(jsonString, 'backup.json', 'Restored Backup');
      const count = ingestParsedNotes(parsed, 'Restored Backup');
      emitToast(`Restored ${count} note(s) from backup`);
      return count;
    },
    [emitToast, ingestParsedNotes]
  );

  const value: NotesContextValue = {
    settings,
    isDarkTheme,
    currentSection,
    filterState,
    isPrivateSafeUnlocked,
    allNotebooks,
    allTags,
    rawNotes,
    filteredNotes,
    pinnedNotes,
    recentNotes,
    privateNotes,
    trashNotes,
    archivedNotes,
    toastMessage,
    dismissToast,
    emitToast,
    selectSection: setCurrentSection,
    updateSearchQuery: (query) =>
      setFilterState((prev) => ({ ...prev, searchQuery: query })),
    setNotebookFilter: (notebookId) =>
      setFilterState((prev) => ({ ...prev, selectedNotebookId: notebookId })),
    setTagFilter: (tag) =>
      setFilterState((prev) => ({ ...prev, selectedTag: tag })),
    setTypeFilter: (type) =>
      setFilterState((prev) => ({ ...prev, selectedType: type })),
    setSortOrder: (sortOrder) =>
      setFilterState((prev) => ({ ...prev, sortOrder })),
    toggleViewMode: () =>
      setFilterState((prev) => ({
        ...prev,
        viewMode: prev.viewMode === 'GRID' ? 'LIST' : 'GRID',
      })),
    getNoteById,
    saveNote,
    togglePinNote,
    toggleFavoriteNote,
    moveNoteToTrash,
    restoreNoteFromTrash,
    deleteNotePermanently,
    emptyTrash,
    duplicateNote,
    toggleArchiveNote,
    archiveNote,
    unarchiveNote,
    setNotePrivacy,
    createNotebook,
    renameNotebook,
    moveNotebookUp,
    moveNotebookDown,
    deleteNotebookWithAction,
    deleteNotebook,
    createTag,
    deleteTag,
    updateSettings,
    setPrivateSafePasscode,
    unlockPrivateSafe,
    lockPrivateSafe,
    getHistoryForNote,
    revertNoteToHistory,
    saveManualHistorySnapshot,
    importFiles,
    importLocalNotes,
    restoreFullBackupJson,
  };

  return <NotesContext.Provider value={value}>{children}</NotesContext.Provider>;
}

export function useNotes(): NotesContextValue {
  const ctx = useContext(NotesContext);
  if (!ctx) throw new Error('useNotes must be used within NotesProvider');
  return ctx;
}
