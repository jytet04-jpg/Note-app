import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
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
import { buildSampleMindMapData } from '../utils/mindMapLayout';
import {
  fetchLanMode,
  getCapacitorLanPlugin,
  LanStatus,
  loginLan,
  logoutLan,
  pullLanWorkspace,
  pushLanWorkspace,
  revokeAllLanSessions,
  startLanServer,
  stopLanServer,
  updateLanPassword,
} from '../services/lanShareService';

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
  seedSampleMindMapWorkspace: () => void;
  linkNotes: (noteIdA: number, noteIdB: number) => void;
  unlinkNotes: (noteIdA: number, noteIdB: number) => void;
  moveNoteToNotebook: (noteId: number, notebookId: number | null) => void;
  addSubItemToNote: (noteId: number, text: string) => void;
  lanModeReady: boolean;
  isLanClient: boolean;
  lanClientUnlocked: boolean;
  lanStatus: LanStatus | null;
  lanAuthenticated: boolean;
  lanLastSyncedAt: number | null;
  refreshLanStatus: () => Promise<void>;
  unlockLanClient: (password: string) => Promise<void>;
  lockLanClient: () => Promise<void>;
  unlockHostLanControls: (password: string) => Promise<void>;
  startHostLanServer: (password: string, port: number) => Promise<void>;
  stopHostLanServer: () => Promise<void>;
  changeHostLanPassword: (newPassword: string) => Promise<void>;
  revokeAllLanClients: () => Promise<void>;
  syncLanNow: () => Promise<void>;
}

const NotesContext = createContext<NotesContextValue | null>(null);

export function NotesProvider({ children }: { children: React.ReactNode }) {
  const [db, setDb] = useState<DatabaseState>(() => {
    const loaded = loadDatabaseState();
    return purgeOldTrashFromState(loaded, 30);
  });
  const nextIdRef = useRef<number>(db.nextId);
  useEffect(() => {
    if (db.nextId > nextIdRef.current) {
      nextIdRef.current = db.nextId;
    }
  }, [db.nextId]);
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

  // Local Network (LAN) sharing & sync state (Bearer token strictly kept in memory only)
  const [lanModeReady, setLanModeReady] = useState(() => Boolean(getCapacitorLanPlugin()));
  const [isLanClient, setIsLanClient] = useState(false);
  const [lanClientUnlocked, setLanClientUnlocked] = useState(false);
  const [lanStatus, setLanStatus] = useState<LanStatus | null>(null);
  const [lanToken, setLanToken] = useState<string | null>(null);
  const [lanLastSyncedAt, setLanLastSyncedAt] = useState<number | null>(null);
  const lastLanVersionRef = useRef<number>(0);
  const skipNextLanPushRef = useRef<boolean>(false);
  const dbRef = useRef<DatabaseState>(db);
  dbRef.current = db;

  // Sync database state to localStorage ONLY on host (never write host notes into remote LAN client storage)
  useEffect(() => {
    if (lanModeReady && !isLanClient) {
      saveDatabaseState(db);
    }
  }, [db, lanModeReady, isLanClient]);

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
    const isCreating = !noteInput.id || noteInput.id === 0;
    const allocatedId = isCreating ? nextIdRef.current++ : (noteInput.id as number);
    setDb((prev) => {
      const now = Date.now();
      let nextState = prev;
      let finalNote: Note;

      if (isCreating) {
        const newId = Math.max(allocatedId, prev.nextId);
        nextIdRef.current = Math.max(nextIdRef.current, newId + 1);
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
          linkedNoteIds: noteInput.linkedNoteIds ?? [],
        };
        nextState = {
          ...prev,
          notes: [finalNote, ...prev.notes],
          nextId: Math.max(prev.nextId + 1, newId + 1),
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
    return allocatedId;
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
      const allocatedId = nextIdRef.current++;
      setDb((prev) => {
        const createdId = Math.max(allocatedId, prev.nextId);
        nextIdRef.current = Math.max(nextIdRef.current, createdId + 1);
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
          nextId: Math.max(prev.nextId + 1, createdId + 1),
        };
      });
      emitToast(`Notebook '${name.trim()}' created`);
      return allocatedId;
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

  const seedSampleMindMapWorkspace = useCallback(() => {
    const sampleGroups = buildSampleMindMapData();
    setDb((prev) => {
      let nextId = prev.nextId;
      const now = Date.now();
      const createdNotebooks: Notebook[] = [];
      const createdNotes: Note[] = [];
      const existingTagNames = new Set(prev.tags.map((t) => t.name.toLowerCase()));
      const createdTags: Tag[] = [];

      sampleGroups.forEach((group, gIdx) => {
        const existingNb = prev.notebooks.find(
          (nb) => nb.name.toLowerCase() === group.notebookName.toLowerCase()
        );
        const nbId = existingNb ? existingNb.id : nextId++;
        if (!existingNb) {
          createdNotebooks.push({
            id: nbId,
            name: group.notebookName,
            colorHex: group.notebookColor,
            iconName: 'folder',
            coverStyle: 'abstract_gradient',
            orderIndex: prev.notebooks.length + gIdx,
            createdTimestamp: now,
          });
        }

        group.notes.forEach((item) => {
          const noteId = nextId++;
          createdNotes.push({
            id: noteId,
            title: item.title,
            content: item.content,
            type: item.type,
            notebookId: nbId,
            notebookName: group.notebookName,
            tagsCsv: item.tagsCsv,
            colorHex: '#FFFFFF',
            isPinned: false,
            isFavorite: false,
            isArchived: false,
            isPrivate: false,
            isInTrash: false,
            trashedTimestamp: 0,
            createdTimestamp: now,
            updatedTimestamp: now,
            checklistJson: item.checklist ? JSON.stringify(item.checklist) : '[]',
            attachmentsJson: '[]',
            sketchPath: null,
            smartCardMetaJson: null,
            tableDataJson: null,
            fontName: null,
            fontSizeSp: null,
          });

          item.tagsCsv.split(',').forEach((rawTag) => {
            const clean = rawTag.trim();
            if (clean && !existingTagNames.has(clean.toLowerCase())) {
              existingTagNames.add(clean.toLowerCase());
              createdTags.push({
                id: nextId++,
                name: clean,
                colorHex: group.notebookColor,
                noteCount: 1,
              });
            }
          });
        });
      });

      return {
        ...prev,
        notebooks: [...prev.notebooks, ...createdNotebooks],
        notes: [...createdNotes, ...prev.notes],
        tags: [...prev.tags, ...createdTags],
        nextId,
      };
    });
    emitToast('Sample mind map workspace created');
  }, [emitToast]);

  const linkNotes = useCallback(
    (noteIdA: number, noteIdB: number) => {
      if (!noteIdA || !noteIdB || noteIdA === noteIdB) return;
      setDb((prev) => ({
        ...prev,
        notes: prev.notes.map((n) => {
          if (n.id === noteIdA) {
            const existing = n.linkedNoteIds || [];
            if (existing.includes(noteIdB)) return n;
            return {
              ...n,
              linkedNoteIds: [...existing, noteIdB],
              updatedTimestamp: Date.now(),
            };
          }
          if (n.id === noteIdB) {
            const existing = n.linkedNoteIds || [];
            if (existing.includes(noteIdA)) return n;
            return {
              ...n,
              linkedNoteIds: [...existing, noteIdA],
              updatedTimestamp: Date.now(),
            };
          }
          return n;
        }),
      }));
      emitToast('Notes connected on Mind Map');
    },
    [emitToast]
  );

  const unlinkNotes = useCallback(
    (noteIdA: number, noteIdB: number) => {
      setDb((prev) => ({
        ...prev,
        notes: prev.notes.map((n) => {
          if (n.id === noteIdA) {
            return {
              ...n,
              linkedNoteIds: (n.linkedNoteIds || []).filter((id) => id !== noteIdB),
              updatedTimestamp: Date.now(),
            };
          }
          if (n.id === noteIdB) {
            return {
              ...n,
              linkedNoteIds: (n.linkedNoteIds || []).filter((id) => id !== noteIdA),
              updatedTimestamp: Date.now(),
            };
          }
          return n;
        }),
      }));
      emitToast('Connection removed');
    },
    [emitToast]
  );

  const moveNoteToNotebook = useCallback(
    (noteId: number, notebookId: number | null) => {
      setDb((prev) => {
        const nb =
          notebookId !== null
            ? prev.notebooks.find((item) => item.id === notebookId)
            : null;
        const nextNotebookName = nb ? nb.name : 'Uncategorized';
        const nextNotebookId = nb ? nb.id : null;
        return {
          ...prev,
          notes: prev.notes.map((n) =>
            n.id === noteId
              ? {
                  ...n,
                  notebookId: nextNotebookId,
                  notebookName: nextNotebookName,
                  updatedTimestamp: Date.now(),
                }
              : n
          ),
        };
      });
      emitToast('Note moved to branch');
    },
    [emitToast]
  );

  const addSubItemToNote = useCallback(
    (noteId: number, text: string) => {
      const clean = text.trim();
      if (!clean) return;
      setDb((prev) => ({
        ...prev,
        notes: prev.notes.map((n) => {
          if (n.id !== noteId) return n;
          if (n.type === 'CHECKLIST') {
            let list: { id: string; text: string; isChecked: boolean; indentLevel: number }[] = [];
            try {
              const parsed = JSON.parse(n.checklistJson || '[]');
              if (Array.isArray(parsed)) list = parsed;
            } catch {
              list = [];
            }
            list.push({
              id: crypto.randomUUID(),
              text: clean,
              isChecked: false,
              indentLevel: 0,
            });
            return {
              ...n,
              checklistJson: JSON.stringify(list),
              updatedTimestamp: Date.now(),
            };
          }
          const nextContent = n.content.trim()
            ? `${n.content.trimEnd()}\n- ${clean}`
            : `- ${clean}`;
          return {
            ...n,
            content: nextContent,
            updatedTimestamp: Date.now(),
          };
        }),
      }));
      emitToast('Sub-item added to note');
    },
    [emitToast]
  );

  const emitToastRef = useRef(emitToast);
  emitToastRef.current = emitToast;

  const refreshLanStatus = useCallback(async () => {
    try {
      const status = await fetchLanMode(lanToken);
      setLanStatus(status);
      setIsLanClient(status.isLanClient);
      if (status.isLanClient && !lanToken) {
        setLanClientUnlocked(false);
        setDb({ notes: [], notebooks: [], tags: [], history: [], nextId: 1 });
      }
      if (!status.isLanClient && status.hostAuthenticated) {
        lastLanVersionRef.current = Math.max(
          lastLanVersionRef.current,
          status.workspaceVersion || 0
        );
      }
    } catch {
      setIsLanClient(false);
      setLanStatus(null);
    } finally {
      setLanModeReady(true);
    }
  }, [lanToken]);

  // Initial LAN mode detection on startup
  useEffect(() => {
    void refreshLanStatus();
  }, [refreshLanStatus]);

  // Android Capacitor native listener for incoming remote LAN workspace updates
  useEffect(() => {
    const cap = getCapacitorLanPlugin();
    if (!cap?.addListener) return;
    let cancelled = false;
    let removeFn: (() => Promise<void> | void) | null = null;
    try {
      const handleOrPromise = cap.addListener('workspaceUpdated', (data) => {
        try {
          const parsed = JSON.parse(data.workspaceJson) as DatabaseState;
          if (parsed && Array.isArray(parsed.notes)) {
            skipNextLanPushRef.current = true;
            lastLanVersionRef.current = data.version;
            setDb(parsed);
            setLanLastSyncedAt(Date.now());
          }
        } catch {
          // Ignore malformed payload
        }
      });
      void Promise.resolve(handleOrPromise)
        .then((handle) => {
          if (cancelled) {
            void handle?.remove?.();
          } else if (handle?.remove) {
            removeFn = handle.remove;
          }
        })
        .catch(() => undefined);
    } catch {
      // Ignore listener registration errors on unsupported WebViews
    }
    return () => {
      cancelled = true;
      if (removeFn) {
        try {
          void removeFn();
        } catch {
          // Ignore cleanup errors
        }
      }
    };
  }, []);

  // Periodic polling for bidirectional sync while LAN sharing is active
  useEffect(() => {
    const activeSync =
      (isLanClient && lanClientUnlocked && Boolean(lanToken)) ||
      (!isLanClient && Boolean(lanStatus?.serverRunning) && Boolean(lanToken));

    if (!activeSync || !lanToken) return;

    const timer = window.setInterval(async () => {
      try {
        const status = await fetchLanMode(lanToken);
        setLanStatus(status);
        if (status.workspaceVersion > lastLanVersionRef.current) {
          if (isLanClient || !getCapacitorLanPlugin()) {
            const pulled = await pullLanWorkspace(lanToken);
            if (pulled.version > lastLanVersionRef.current && pulled.workspace) {
              skipNextLanPushRef.current = true;
              lastLanVersionRef.current = pulled.version;
              setDb(pulled.workspace);
              setLanLastSyncedAt(Date.now());
            }
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (msg.includes('401') || msg.toLowerCase().includes('authentication')) {
          setLanToken(null);
          if (isLanClient) {
            setLanClientUnlocked(false);
            setDb({ notes: [], notebooks: [], tags: [], history: [], nextId: 1 });
            emitToastRef.current('Local network session disconnected');
          }
        }
      }
    }, 3000);

    return () => window.clearInterval(timer);
  }, [isLanClient, lanClientUnlocked, lanStatus?.serverRunning, lanToken]);

  // Debounced push of local workspace edits to LAN server
  useEffect(() => {
    const canPush =
      (isLanClient && lanClientUnlocked && Boolean(lanToken)) ||
      (!isLanClient && Boolean(lanStatus?.serverRunning) && Boolean(lanToken));

    if (!canPush || !lanToken) return;
    if (skipNextLanPushRef.current) {
      skipNextLanPushRef.current = false;
      return;
    }

    const timer = window.setTimeout(async () => {
      try {
        const res = await pushLanWorkspace(dbRef.current, lanToken);
        lastLanVersionRef.current = Math.max(lastLanVersionRef.current, res.version);
        setLanLastSyncedAt(Date.now());
      } catch {
        // Ignore transient sync error
      }
    }, 350);

    return () => window.clearTimeout(timer);
  }, [db, isLanClient, lanClientUnlocked, lanStatus?.serverRunning, lanToken]);

  const unlockLanClient = useCallback(async (password: string) => {
    const res = await loginLan(password);
    setLanToken(res.token);
    if (res.workspace) {
      skipNextLanPushRef.current = true;
      setDb(res.workspace);
    }
    lastLanVersionRef.current = res.version || 1;
    setLanClientUnlocked(true);
    setLanLastSyncedAt(Date.now());
    const status = await fetchLanMode(res.token).catch(() => null);
    if (status) setLanStatus(status);
  }, []);

  const lockLanClient = useCallback(async () => {
    if (lanToken) {
      await logoutLan(lanToken);
    }
    setLanToken(null);
    setLanClientUnlocked(false);
    setDb({ notes: [], notebooks: [], tags: [], history: [], nextId: 1 });
  }, [lanToken]);

  const unlockHostLanControls = useCallback(async (password: string) => {
    const res = await loginLan(password);
    setLanToken(res.token);
    lastLanVersionRef.current = res.version || 1;
    const status = await fetchLanMode(res.token);
    setLanStatus(status);
    emitToast('Local network controls unlocked');
  }, [emitToast]);

  const startHostLanServer = useCallback(
    async (password: string, port: number) => {
      const { status, token } = await startLanServer({
        password,
        port,
        workspace: dbRef.current,
        token: lanToken,
      });
      if (token) setLanToken(token);
      setLanStatus(status);
      lastLanVersionRef.current = status.workspaceVersion || 1;
      setLanLastSyncedAt(Date.now());
      emitToast(`Local network server started on port ${status.port}`);
    },
    [lanToken, emitToast]
  );

  const stopHostLanServer = useCallback(async () => {
    const tokenToUse = lanToken || (getCapacitorLanPlugin() ? 'native-host' : '');
    if (!tokenToUse) {
      throw new Error('Unlock local network controls first');
    }
    const status = await stopLanServer(tokenToUse);
    setLanStatus(status);
    if (!status.envLocked) {
      setLanToken(null);
    }
    emitToast('Local network server stopped');
  }, [lanToken, emitToast]);

  const changeHostLanPassword = useCallback(
    async (newPassword: string) => {
      const tokenToUse = lanToken || (getCapacitorLanPlugin() ? 'native-host' : '');
      if (!tokenToUse) {
        throw new Error('Unlock local network controls first');
      }
      await updateLanPassword(newPassword, tokenToUse);
      const status = await fetchLanMode(tokenToUse);
      setLanStatus(status);
      emitToast('Local network password updated & old devices disconnected');
    },
    [lanToken, emitToast]
  );

  const revokeAllLanClients = useCallback(async () => {
    const tokenToUse = lanToken || (getCapacitorLanPlugin() ? 'native-host' : '');
    if (!tokenToUse) {
      throw new Error('Unlock local network controls first');
    }
    await revokeAllLanSessions(tokenToUse);
    const status = await fetchLanMode(tokenToUse);
    setLanStatus(status);
    emitToast('All remote devices disconnected');
  }, [lanToken, emitToast]);

  const syncLanNow = useCallback(async () => {
    const tokenToUse = lanToken || (getCapacitorLanPlugin() ? 'native-host' : '');
    if (!tokenToUse) return;
    const res = await pushLanWorkspace(dbRef.current, tokenToUse);
    lastLanVersionRef.current = Math.max(lastLanVersionRef.current, res.version);
    setLanLastSyncedAt(Date.now());
    const status = await fetchLanMode(tokenToUse).catch(() => null);
    if (status) setLanStatus(status);
    emitToast('Notes synced on local network');
  }, [lanToken, emitToast]);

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
    seedSampleMindMapWorkspace,
    linkNotes,
    unlinkNotes,
    moveNoteToNotebook,
    addSubItemToNote,
    lanModeReady,
    isLanClient,
    lanClientUnlocked,
    lanStatus,
    lanAuthenticated: Boolean(lanToken) || Boolean(getCapacitorLanPlugin()),
    lanLastSyncedAt,
    refreshLanStatus,
    unlockLanClient,
    lockLanClient,
    unlockHostLanControls,
    startHostLanServer,
    stopHostLanServer,
    changeHostLanPassword,
    revokeAllLanClients,
    syncLanNow,
  };

  return <NotesContext.Provider value={value}>{children}</NotesContext.Provider>;
}

export function useNotes(): NotesContextValue {
  const ctx = useContext(NotesContext);
  if (!ctx) throw new Error('useNotes must be used within NotesProvider');
  return ctx;
}
