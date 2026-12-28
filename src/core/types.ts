export interface Region { x: number; y: number; width: number; height: number } // normalized 0-1
export interface Question { id: string; page?: number; region?: Region } // no page or region until its box is drawn
export type DrawnQuestion = Question & { page: number; region: Region };
export interface KeyDoc { maxPoints: Record<string, number> }
export interface AnswerKey extends KeyDoc { questions: Question[] } // contents of an exported key.json
export type Boxes = Record<string, { page: number; region: Region }>; // by question
export interface ManifestEntry { student_id: string; name: string }
export interface Issue { kind: string; message: string; student_id?: string }
