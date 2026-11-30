import type { DesignAction, DesignIntent, Program, Surface } from './intent';
import { FINISH_WORDS, ITEM_WORDS, MOOD_WORDS, PROGRAM_WORDS, STYLE_WORDS, SURFACE_WORDS } from './vocabulary';

/**
 * Reads a request with rules. It understands a fixed vocabulary, says what it did not understand, and is
 * the same every time. A language model can be put in front of it, see llm.ts.
 */
type Words<K extends string> = Record<K, string[]>;
interface Hit<K extends string> { key: K; at: number; end: number; phrase: string }

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[-\s]+/g, '[-\\s]+');
function table<K extends string>(words: Words<K>): { key: K; re: RegExp; n: number }[] {
  return (Object.entries(words) as [K, string[]][]).flatMap(([key, list]) => list.map((w) => ({ key, re: new RegExp(`(?<![\\w-])${esc(w)}(?:e?s)?(?![\\w-])`, 'g'), n: w.length })))
    .sort((a, b) => b.n - a.n);
}
const ITEMS = table(ITEM_WORDS), FINISH = table(FINISH_WORDS), STYLE = table(STYLE_WORDS), PROGRAM = table(PROGRAM_WORDS), MOOD = table(MOOD_WORDS), SURFACE = table(SURFACE_WORDS);

/** Non-overlapping matches, longest phrase first. `taken` marks characters already explained by something else. */
function scan<K extends string>(text: string, list: ReturnType<typeof table<K>>, taken: boolean[]): Hit<K>[] {
  const out: Hit<K>[] = [];
  for (const { key, re } of list) {
    for (const m of text.matchAll(re)) {
      const at = m.index, end = at + m[0].length;
      if (taken.slice(at, end).some(Boolean)) continue;
      taken.fill(true, at, end);
      out.push({ key, at, end, phrase: m[0] });
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

const VERB_WORDS = 'make convert change use add replace swap remove delete get rid out take put place paint repaint turn create give install set keep leave furnish decorate redesign redecorate switch apply cover want hang redo update transform bring';
const NUMBERS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, pair: 2, couple: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8 };
/** "over the dining table": what follows is where something goes, not something to add. */
const PLACE = /\b(?:near|next to|beside|opposite|facing|under|behind|in front of|against|in the corner|by the|at the|on both sides of|on either side of|each side of|between|over|above|around|below|on the (?:left|right|north|south|east|west)|on top of)\b[^,]{0,60}/g;
const SIZE = /\b\d+(?:\.\d+)?\s?(?:m|cm|mm|metres?|meters?|feet|foot|ft|inch(?:es)?)\b/g;
/** Words that carry no request of their own. What is left after these and the vocabulary is shown as not used. */
const FILLER = new Set((VERB_WORDS + ' a an the this that these those my our your it its in on of for from with and or to into as by at all every each some any more lots lot of please can could would should will you we i me us need needs be is are was give do does did not no just only also very really quite nice nicely beautiful lovely good new existing old current whole entire room rooms space interior design style look looks feel theme home house apartment flat place everything rest one two three four five six seven eight nine ten pair couple single set up using made called like love have has lets furniture furnishings colour color colours colors finish finishes touch touches elements element lighting light lights lamp warmer cooler window windows realistic shadows shadow natural').split(' '));
const STRUCTURE = /\b(?:wall|door|doorway|window|opening|partition|arch)s?\b/;
const CHANGE_STRUCTURE = /\b(?:remove|demolish|knock(?:\s+down)?|tear|take\s+(?:down|out)|break|move|shift|relocate|widen|enlarge|extend|bigger|larger|smaller|close\s+(?:off|up)|block\s+up|build|construct|new|add|put|replace)\b/;
const FINE_WITH_WALLS = /\b(?:wall\s*-?\s*(?:panel|panell?ing|art|cabinet|colou?r|paint|paper|shelf|mirror|light)s?|window\s+(?:curtain|blind|seat|treatment)s?|curtain|blind|drape)s?\b/;
const VERBS = 'make|convert|change|use|add|replace|swap|remove|delete|get rid of|take out|put|place|paint|turn|create|give|install|set|keep|leave|do not|don\'t|furnish|decorate|redesign|redecorate|switch|apply|cover|hang|repaint|i want|i\'d like|please|i would like|let\'s have|have';
const SPLIT = new RegExp(`\\s*(?:[.;!?\\n]+|,?\\s+but\\s+(?=(?:${VERBS})\\b)|,\\s*(?:and\\s+)?(?=(?:${VERBS})\\b)|\\s+(?:and|then)\\s+(?=(?:${VERBS})\\b))\\s*`, 'g');

export function interpret(prompt: string): DesignIntent {
  const text = prompt.toLowerCase().replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim().slice(0, 1000);
  const intent: DesignIntent = { actions: [], keep: [], refused: [], unclear: [] };
  for (const clause of text.split(SPLIT).map((c) => c.trim()).filter(Boolean)) readClause(clause, intent);
  // Asked for twice in different words is asked for once.
  const seen = new Set<string>();
  intent.actions = intent.actions.filter((a) => {
    const key = JSON.stringify(a);
    return a.kind === 'add' || !seen.has(key) ? (seen.add(key), true) : false;
  }).slice(0, 30);
  intent.keep = [...new Set(intent.keep)];
  intent.refused = intent.refused.slice(0, 10);
  intent.unclear = [...new Set(intent.unclear)].slice(0, 10);
  return intent;
}

function readClause(clause: string, out: DesignIntent): void {
  const taken = new Array<boolean>(clause.length).fill(false);
  // Items first: the office of "office chair" is not a room.
  const places = [...clause.matchAll(PLACE)].map((m) => ({ at: m.index, end: m.index + m[0].length, text: m[0].trim() }));
  const items = scan(clause, ITEMS, taken).filter((i) => !places.some((p) => i.at >= p.at && i.end <= p.end));
  const room = scope(clause, taken);
  const before = out.actions.length + out.keep.length + out.refused.length;

  if (/^(?:please\s+)?(?:keep|leave|do not|don't|without)\b/.test(clause)) {
    for (const s of scan(clause, SURFACE, taken)) out.keep.push(s.key);
    if (/\bfurniture\b|\beverything else\b/.test(clause)) out.keep.push('furniture');
    if (out.actions.length + out.keep.length + out.refused.length === before) out.unclear.push(clause);
    return;
  }
  const structureAt = clause.search(STRUCTURE);
  if (items.length && /\b(?:move|shift|relocate|rotate)\b/.test(clause) && (structureAt < 0 || items[0]!.at < structureAt)) {
    out.unclear.push(`${clause.slice(0, 120)} (furniture is moved by dragging it in the model)`);
    return;
  }
  if (/\b(?:one|a single|an?|accent|feature)\s+(?:\w+\s+)?wall\b(?!\s*-?\s*(?:panel|art|cabinet))/.test(clause) && /\b(?:paint|make|accent|feature|colou?r)\b/.test(clause) && !items.length) {
    // Painting all of them would not be what was asked.
    out.unclear.push(`${clause.slice(0, 120)} (one wall cannot be picked by description; select it in the model and choose its finish)`);
    return;
  }
  if (STRUCTURE.test(clause) && CHANGE_STRUCTURE.test(clause) && structural(clause)) {
    out.refused.push(clause.slice(0, 200));
    return;
  }

  const panels = /\b(?:(\w+(?:\s+\w+)?)\s+)?wall\s*-?\s*panel(?:s|l?ing)?\b|\bpanell?ing\b/.exec(clause);
  if (panels) {
    const f = scan(clause.slice(0, panels.index + panels[0].length), FINISH, taken.slice(0, panels.index + panels[0].length))[0];
    taken.fill(true, panels.index, panels.index + panels[0].length);
    if (f) taken.fill(true, f.at, f.end);
    out.actions.push({ kind: 'wallPanels', finish: f?.key ?? 'oak', room });
  }
  const ceiling = /\b(?:false|dropped|drop|suspended|tray)\s+ceiling\b/.exec(clause);
  const glow = /\b(?:indirect|cove|hidden|concealed|recessed)\s+(?:light(?:ing|s)?|led)\b|\bled strip\b/.exec(clause);
  if (ceiling || glow) {
    for (const m of [ceiling, glow]) if (m) taken.fill(true, m.index, m.index + m[0].length);
    out.actions.push({ kind: 'falseCeiling', glow: !!glow, room });
  }

  const swap = /\b(?:replace|swap|change|switch)\b(.*?)\b(?:with|for|to|into)\b(.*)$/.exec(clause);
  if (swap) {
    const from = scan(swap[1]!, ITEMS, [])[0], rest = new Array<boolean>(swap[2]!.length).fill(false), to = scan(swap[2]!, ITEMS, rest)[0];
    const finish = scan(swap[2]!, FINISH, rest).filter((f) => !to || f.at < to.at + 40)[0];
    if (from && to) {
      out.actions.push({ kind: 'replace', from: from.key, to: to.key, finish: finish?.key ?? null, room });
      return;
    }
    if (from && finish) {
      out.actions.push({ kind: 'refinish', item: from.key, finish: finish.key, room });
      return;
    }
  }
  if (/\b(?:remove|delete|get rid of|take out|without)\b/.test(clause)) {
    const gone = items;
    for (const g of gone) out.actions.push({ kind: 'remove', item: g.key, room });
    if (gone.length) return;
  }

  const moods = scan(clause, MOOD, taken);
  for (const m of moods) out.actions.push({ kind: 'light', mood: m.key });
  if (!moods.length) {
    const loose = /\b(warm|cool|bright|dim|soft|natural)\w*\b(?=[^.]*\blight)/.exec(clause);
    if (loose && !ceiling && !glow) out.actions.push({ kind: 'light', mood: ({ warm: 'warm', cool: 'cool', bright: 'bright', dim: 'dim', soft: 'warm', natural: 'daylight' } as const)[loose[1] as 'warm'] });
  }
  const styles = scan(clause, STYLE, taken);
  const programs = scan(clause, PROGRAM, taken);
  const surfaces = scan(clause, SURFACE, taken);
  const finishes = scan(clause, FINISH, taken);
  // "Luxury modern" is luxury. Modern alone is a style only when nothing more specific was said and it does not describe an item.
  const named = styles.filter((s) => s.key !== 'modern');
  const modern = styles.find((s) => s.key === 'modern' && !items.some((i) => i.at > s.end && /^\s+(?:\S+\s+)?$/.test(clause.slice(s.end, i.at))));
  const style = named.find((s) => !items.some((i) => i.at > s.at && i.at - s.end < 4)) ?? modern;
  if (style) out.actions.push({ kind: 'style', style: style.key, room });
  if (programs.length && /\b(?:create|convert|turn|furnish|make|set up)\b/.test(clause)) {
    const target = programs.at(-1)!;
    // "Make the bedroom white" names a room. "Turn this into an office" names what it should become.
    if (/\b(?:create|furnish|set up)\b|\b(?:into|as)\b/.test(clause)) out.actions.push({ kind: 'furnish', program: target.key as Program, room: room && room !== target.phrase ? room : null });
  }

  const used = new Set<Hit<string>>();
  // "Change the wooden floor to carpet": the last word is what it becomes.
  const becomes = /\b(?:change|replace|swap|switch|turn)\b/.test(clause) ? /\b(?:to|with|for|into)\b/.exec(clause) : null;
  if (becomes && surfaces.some((s) => s.end <= becomes.index)) for (const f of finishes) if (f.end <= becomes.index) used.add(f);
  const claim = (at: number, end: number, reach = 22): Hit<string> | null => {
    // "beige walls", "walls in beige", "floor to white marble": the nearest unused finish that no other noun stands before.
    let best: Hit<string> | null = null, bestD = reach;
    for (const f of finishes) {
      if (used.has(f)) continue;
      const d = f.end <= at ? at - f.end : f.at - end;
      const between = f.end <= at ? clause.slice(f.end, at) : clause.slice(end, f.at);
      if (d < 0 || d >= bestD || (/,|\bwith\b/.test(between) && !becomes) || (f.at >= end && !/^\s*$|\b(?:to|in|with|of|into|as|be|is|made|using)\b/.test(between))) continue;
      if ([...items, ...surfaces].some((n) => n.at >= Math.min(f.end, end) && n.end <= Math.max(f.at, at) && n.at !== at)) continue;
      best = f;
      bestD = d;
    }
    if (best) used.add(best);
    return best;
  };
  for (const s of surfaces) {
    if (panels && s.key === 'walls') continue;
    const f = claim(s.at, s.end) ?? claim(s.at, s.end, 60);
    if (f) out.actions.push({ kind: 'finish', surface: s.key as Surface, finish: s.key === 'walls' ? f.key : forFloor(f.key, s.key as Surface), room });
  }
  const paints = /\b(?:re)?paint\b/.test(clause) && !surfaces.length;
  for (const i of items) {
    const f = claim(i.at, i.end);
    const lead = [...clause.slice(Math.max(0, i.at - 40), i.at).matchAll(/\b(\d{1,3}|a|an|one|two|pair|couple|three|four|five|six|seven|eight)\b(?=(?:\s+[\w-]+){0,4}\s*$)/g)].at(-1);
    const count = lead ? Math.min(12, NUMBERS[lead[1]!] ?? Number(lead[1])) : 1;
    const many = /s$/.test(i.phrase) && !lead ? (i.key === 'chair' ? 4 : i.key === 'curtains' ? 8 : 2) : Math.max(1, count);
    // "The sofa in brown leather" is one that is there. "A sofa in brown leather" is a new one.
    const existing = /\b(?:the|my|our)\s+$/.test(clause.slice(0, i.at)) && !/\b(?:add|put|place|install|include|new)\b/.test(clause);
    if ((existing || /\b(?:make|paint|change|turn|cover)\b/.test(clause)) && f && !/\badd\b|\bwith\b/.test(clause.slice(0, i.at))) out.actions.push({ kind: 'refinish', item: i.key, finish: f.key, room });
    else out.actions.push({ kind: 'add', item: i.key, count: many, finish: f?.key ?? null, room });
  }
  if (items.length || panels) {
    // Positions and sizes are not read. Saying so is better than pretending.
    for (const text of [...places.map((p) => p.text), ...[...clause.matchAll(SIZE)].map((m) => m[0])]) out.unclear.push(`${text} (places and sizes are chosen for you; adjust them by hand)`);
  }
  if (!surfaces.length && !items.length && finishes.length && !panels) {
    const f = finishes[0]!;
    used.add(f);
    if (paints || /\bcolou?r\b|\bmake\b.*\b(?:room|it)\b/.test(clause)) out.actions.push({ kind: 'finish', surface: 'walls', finish: f.key, room });
  }
  if (out.actions.length + out.keep.length + out.refused.length === before) {
    out.unclear.push(clause.slice(0, 200));
    return;
  }
  for (const p of places) taken.fill(true, p.at, p.end);
  for (const m of clause.matchAll(SIZE)) taken.fill(true, m.index, m.index + m[0].length);
  const spare = finishes.filter((f) => !used.has(f)).map((f) => f.phrase);
  if (spare.length) out.unclear.push(`${spare.join(', ').slice(0, 150)} (not used)`);
  const left = [...clause.matchAll(/[a-z][a-z'-]+/g)].filter((m) => !taken[m.index] && !FILLER.has(m[0].replace(/(?:er|ing)$/, '')) && !FILLER.has(m[0])).map((m) => m[0]);
  if (left.length) out.unclear.push(`${left.join(' ').slice(0, 150)} (not used)`);
}

/** "White" on a floor means a floor you could buy. */
function forFloor(finish: string, s: Surface): string {
  if (s !== 'floor') return finish;
  return ({ white: 'marble-white', black: 'marble-black', beige: 'marble-beige', grey: 'tile-grey', charcoal: 'tile-dark', cream: 'marble-beige' } as Record<string, string>)[finish] ?? finish;
}

/** True when the sentence really is about moving or cutting structure, and not about what is put on it. */
function structural(clause: string): boolean {
  const c = clause.replace(new RegExp(FINE_WITH_WALLS.source, 'g'), ' ');
  if (!STRUCTURE.test(c)) return false;
  if (/\b(?:remove|demolish|knock|tear|take\s+(?:down|out)|break|move|shift|relocate|widen|enlarge|extend|close\s+(?:off|up)|block\s+up|build|construct)\b[^,]*\b(?:wall|door|doorway|window|opening|partition|arch)/.test(c)) return true;
  if (/\b(?:make|change)\b[^,]*\b(?:wall|door|doorway|window|opening)s?\b[^,]*\b(?:bigger|larger|smaller|wider|taller)\b/.test(c)) return true;
  if (/\b(?:bigger|larger|smaller|wider|taller|new|another|extra)\s+(?:\w+\s+)?(?:wall|door|doorway|window|opening|partition)s?\b/.test(c)) return true;
  return /\b(?:add|put|create)\b\s+(?:a|an|another|two|three|\d+)\s+(?:\w+\s+)?(?:wall|door|doorway|window|opening|partition|arch)s?\b(?!\s*(?:panel|art|cabinet))/.test(c);
}

/** "in the bedroom", "bedroom walls", "living room floor": where the clause applies. */
function scope(clause: string, taken: boolean[]): string | null {
  const m = /\b(?:in|of|for|from|inside|to)\s+(?:the|my|our|a)?\s*((?:\w+\s+){0,2}?(?:room|bedroom|kitchen|bathroom|office|hallway|hall|corridor|lounge|study)(?:\s+\d+)?)\b/.exec(clause)
    ?? /\b(?:the|my|our)\s+((?:[a-z]+\s+)?(?:room|bedroom|kitchen|bathroom|office|hallway|hall|corridor|lounge|study)(?:\s+\d+)?)(?:'s)?\b/.exec(clause);
  if (!m) return null;
  const name = m[1]!.trim().replace(/^(?:the|my|our|a)\s+/, '');
  // "into an office" is what a room becomes, not where it is.
  if (/\b(?:into|as)\s+(?:a|an|the)?\s*(?:\w+\s+){0,2}$/.test(clause.slice(0, m.index + m[0].length - m[1]!.length))) return null;
  if (/^(?:this |whole |entire )?room$/.test(name)) return null;
  const at = m.index + m[0].lastIndexOf(m[1]!);
  if (taken.slice(at, at + m[1]!.length).some(Boolean)) return null;
  taken.fill(true, at, at + m[1]!.length);
  return name.slice(0, 60);
}
