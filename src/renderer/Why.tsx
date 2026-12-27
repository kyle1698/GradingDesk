// Says what's wrong right under the field it's about. Give the field itself the class "bad".
export const Why = ({ text }: { text?: string | null | false }) => text ? <span className="why" role="alert">{text}</span> : null;
export const bad = (problem: unknown): string => problem ? 'bad' : '';
