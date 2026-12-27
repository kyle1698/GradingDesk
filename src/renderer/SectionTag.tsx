// A section's name in its color. Colors follow the order of the sections in Grade settings; from the fifth on they're gray.
const COLORS = 4;
export const sectionClass = (name: string, sections: { name: string }[]) => { const i = sections.findIndex(s => s.name === name); return `section-${i >= 0 && i < COLORS ? i : 'more'}`; };
export const SectionTag = ({ name, sections }: { name: string; sections: { name: string }[] }) => <span className={`section-tag ${sectionClass(name, sections)}`}>{name}</span>;
