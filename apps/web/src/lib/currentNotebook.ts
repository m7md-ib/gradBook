/**
 * Which of the owner's notebooks the dashboard shows. It used to always be
 * the newest one, so an owner with more than one (say an active notebook and
 * a draft started later) could not reach the other.
 */
const KEY = 'daftar.currentNotebookId';

export function getCurrentNotebookId(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function setCurrentNotebookId(id: string): void {
  try {
    localStorage.setItem(KEY, id);
  } catch {
    // Private mode: the dashboard falls back to the newest notebook.
  }
}
