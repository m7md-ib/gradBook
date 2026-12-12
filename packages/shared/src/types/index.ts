export interface NotebookStats {
  totalMessages: number;
  pendingMessages: number;
  approvedMessages: number;
  /** null when the notebook's package doesn't include detailed statistics. */
  totalVisitors: number | null;
  qrScans: number | null;
  shareClicks: number | null;
  mostActiveDay: string | null;
  detailedStatsLocked: boolean;
}

export interface JwtAccessPayload {
  sub: string;
  role: 'graduate' | 'admin';
  email: string;
}

export interface StoredFile {
  key: string;
  url: string;
  contentType: string;
  sizeBytes: number;
}
