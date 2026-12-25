export interface Region { x: number; y: number; width: number; height: number } // normalized 0-1
export interface Question { id: string; page: number; region: Region }
export interface TemplateDoc { questions: Question[] }
export interface KeyDoc { maxPoints: Record<string, number> }
export interface ManifestEntry { student_id: string; name: string }
export type GradeStatus = 'ungraded' | 'partial' | 'graded';
export interface GradeRow {
  student_id: string; name: string; orphaned?: boolean; stale?: boolean;
  points: Record<string, string>; // raw entered text; '' = ungraded
  status: GradeStatus; total: string; max: string; percent: string;
}
export interface Issue { kind: string; message: string; student_id?: string }
