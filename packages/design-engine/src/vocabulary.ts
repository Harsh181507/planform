import type { Mood, Program, Style, Surface } from './intent';

/** Longer phrases are tried first, so "coffee table" is not read as "table". */
export const ITEM_WORDS: Record<string, string[]> = {
  'sofa-l': ['l-shaped sofa', 'l shaped sofa', 'l shape sofa', 'sectional sofa', 'sectional couch', 'corner sofa', 'sectional'],
  'sofa-3': ['three-seat sofa', 'three seater sofa', 'three-seater', '3 seater sofa', 'sofa', 'couch', 'settee'],
  armchair: ['armchair', 'arm chair', 'lounge chair', 'accent chair', 'reading chair'],
  chair: ['dining chair', 'chair'],
  'office-chair': ['office chair', 'desk chair', 'swivel chair'],
  'bar-stool': ['bar stool', 'barstool', 'counter stool'],
  'coffee-table': ['coffee table', 'centre table', 'center table'],
  'side-table': ['side table', 'end table'],
  'dining-table': ['dining table', 'kitchen table'],
  desk: ['study table', 'work table', 'writing desk', 'desk'],
  'bed-king': ['king-size bed', 'king size bed', 'king sized bed', 'king bed', 'double bed', 'queen bed', 'queen size bed', 'bed'],
  'bed-single': ['single bed', 'twin bed'],
  nightstand: ['nightstand', 'night stand', 'bedside table', 'bed side table'],
  wardrobe: ['wardrobe', 'closet', 'almirah', 'armoire'],
  bookshelf: ['bookshelf', 'book shelf', 'bookcase', 'shelving', 'shelf'],
  sideboard: ['sideboard', 'credenza', 'buffet'],
  'tv-unit': ['tv unit', 'tv stand', 'television', 'media unit', 'tv'],
  counter: ['kitchen counter', 'counter', 'base cabinet'],
  'wall-cabinet': ['wall cabinet', 'upper cabinet', 'overhead cabinet'],
  'kitchen-island': ['kitchen island', 'island'],
  fridge: ['refrigerator', 'fridge'],
  stove: ['stove', 'cooker', 'hob'],
  toilet: ['toilet', 'wc'],
  basin: ['wash basin', 'washbasin', 'vanity', 'basin', 'sink'],
  bathtub: ['bathtub', 'bath tub'],
  'floor-lamp': ['floor lamp', 'standing lamp'],
  pendant: ['pendant light', 'pendant lamp', 'pendant', 'chandelier', 'hanging light', 'hanging lamp'],
  plant: ['potted plant', 'indoor plant', 'house plant', 'plant', 'greenery'],
  rug: ['area rug', 'rug', 'carpet runner'],
  artwork: ['artwork', 'painting', 'wall art', 'picture frame', 'art piece'],
  mirror: ['mirror'],
  curtains: ['curtain', 'drape', 'blinds'],
};

export const FINISH_WORDS: Record<string, string[]> = {
  'marble-white': ['white italian marble', 'italian marble', 'white marble', 'carrara', 'marble'], 'marble-black': ['black marble', 'dark marble'],
  'marble-beige': ['beige marble', 'cream marble'],
  'tile-white': ['white tile', 'white tiles', 'ceramic tile', 'tiles', 'tile'], 'tile-grey': ['grey tile', 'gray tile', 'grey tiles', 'gray tiles', 'porcelain'], 'tile-dark': ['dark tile', 'black tile', 'dark tiles', 'black tiles'],
  oak: ['light oak', 'oak', 'warm wooden', 'warm wood', 'wooden', 'hardwood', 'timber', 'parquet', 'wood'], walnut: ['walnut'], teak: ['teak', 'mahogany'],
  ebony: ['dark wood', 'dark wooden', 'ebony', 'wenge'], ash: ['grey wood', 'gray wood', 'ash wood'], bleached: ['bleached pine', 'pale wood', 'light wood', 'pine', 'white oak', 'birch'],
  concrete: ['polished concrete', 'concrete', 'cement', 'microcement'], terrazzo: ['terrazzo'], brick: ['exposed brick', 'brick'], carpet: ['wall to wall carpet', 'carpeted', 'carpeting', 'carpet'],
  'velvet-green': ['green velvet', 'emerald velvet', 'velvet'], 'velvet-navy': ['navy velvet', 'blue velvet'], 'leather-brown': ['brown leather', 'tan leather', 'leather'], 'leather-black': ['black leather'],
  linen: ['linen'], 'fabric-grey': ['grey fabric', 'gray fabric'], 'fabric-beige': ['beige fabric'], 'fabric-blue': ['blue fabric'],
  brass: ['brass', 'gold', 'golden'], steel: ['stainless steel', 'steel', 'chrome', 'silver'], 'black-metal': ['black metal', 'iron'],
  cream: ['cream', 'ivory', 'off-white', 'off white'], white: ['white'], beige: ['beige', 'sand', 'tan'], greige: ['greige', 'taupe'], charcoal: ['charcoal', 'dark grey', 'dark gray', 'anthracite'],
  grey: ['light grey', 'light gray', 'grey', 'gray'], black: ['black'], sage: ['sage green', 'sage', 'light green', 'mint'], green: ['forest green', 'dark green', 'emerald', 'green'],
  navy: ['navy blue', 'navy', 'dark blue'], blue: ['slate blue', 'light blue', 'sky blue', 'blue'], terracotta: ['terracotta', 'terra cotta', 'rust', 'orange', 'clay'], blush: ['blush', 'pink', 'rose'], yellow: ['ochre', 'mustard', 'yellow'],
};

export const STYLE_WORDS: Record<Style, string[]> = {
  luxury: ['luxurious', 'luxury', 'luxe', 'opulent', 'high-end', 'high end', 'elegant', 'premium'], scandinavian: ['scandinavian', 'scandi', 'nordic'], japandi: ['japandi', 'japanese', 'zen', 'wabi-sabi', 'wabi sabi'],
  minimalist: ['minimalistic', 'minimalist', 'minimal'], industrial: ['industrial', 'loft style', 'loft-style'], classic: ['classical', 'classic', 'traditional', 'victorian'],
  bohemian: ['bohemian', 'boho', 'eclectic'], modern: ['contemporary', 'modern'],
};
export const PROGRAM_WORDS: Record<Program, string[]> = {
  bedroom: ['bedroom', 'bed room', 'guest room', 'kids room'], living: ['living room', 'livingroom', 'lounge', 'sitting room', 'family room', 'drawing room'], dining: ['dining room', 'dining area', 'dining'],
  office: ['home office', 'office', 'study room', 'study', 'workspace', 'work space'], kitchen: ['kitchen'], bathroom: ['bathroom', 'bath room', 'washroom'],
};
export const MOOD_WORDS: Record<Mood, string[]> = {
  daylight: ['natural daylight', 'natural light', 'daylight', 'sunlight', 'realistic shadows', 'sunny'], evening: ['evening light', 'sunset', 'golden hour', 'night light', 'evening'],
  warm: ['warm lighting', 'warm light', 'warm lights', 'cosy lighting', 'cozy lighting', 'soft lighting', 'ambient lighting'], cool: ['cool lighting', 'cool light', 'white lighting', 'cold light'],
  bright: ['bright lighting', 'bright light', 'brighter', 'well lit', 'well-lit'], dim: ['dim lighting', 'dim light', 'dimmer', 'moody lighting', 'moody', 'darker lighting'],
};
export const SURFACE_WORDS: Record<Surface, string[]> = { walls: ['walls', 'wall'], floor: ['flooring', 'floors', 'floor'], ceiling: ['ceilings', 'ceiling'] };

/** What each style does to a room. Three palettes each, which become the variants. */
export interface Palette { name: string; walls: string; floor: string; ceiling: string; fabric: string; wood: string; metal: string; mood: Mood }
const p = (name: string, walls: string, floor: string, ceiling: string, fabric: string, wood: string, metal: string, mood: Mood): Palette => ({ name, walls, floor, ceiling, fabric, wood, metal, mood });
export const PALETTES: Record<Style, [Palette, Palette, Palette]> = {
  modern: [p('Warm neutral', 'greige', 'oak', 'white', 'fabric-grey', 'walnut', 'black-metal', 'daylight'), p('Crisp', 'white', 'ash', 'white', 'fabric-blue', 'oak', 'black-metal', 'bright'), p('Deep', 'charcoal', 'walnut', 'white', 'leather-brown', 'walnut', 'brass', 'warm')],
  luxury: [p('Marble and brass', 'cream', 'marble-white', 'white', 'velvet-green', 'walnut', 'brass', 'warm'), p('Beige stone', 'beige', 'marble-beige', 'cream', 'linen', 'walnut', 'brass', 'warm'), p('Black marble', 'greige', 'marble-black', 'white', 'velvet-navy', 'ebony', 'brass', 'evening')],
  minimalist: [p('White', 'white', 'bleached', 'white', 'linen', 'bleached', 'steel', 'daylight'), p('Concrete', 'grey', 'concrete', 'white', 'fabric-grey', 'ash', 'black-metal', 'cool'), p('Sand', 'cream', 'oak', 'white', 'fabric-beige', 'oak', 'steel', 'daylight')],
  scandinavian: [p('Birch', 'white', 'bleached', 'white', 'fabric-grey', 'bleached', 'black-metal', 'daylight'), p('Sage', 'sage', 'oak', 'white', 'linen', 'oak', 'black-metal', 'daylight'), p('Blue', 'cream', 'bleached', 'white', 'fabric-blue', 'oak', 'steel', 'bright')],
  industrial: [p('Brick', 'brick', 'concrete', 'grey', 'leather-brown', 'walnut', 'black-metal', 'warm'), p('Concrete', 'concrete', 'ebony', 'grey', 'leather-black', 'walnut', 'black-metal', 'dim'), p('Loft', 'white', 'concrete', 'white', 'leather-brown', 'teak', 'black-metal', 'daylight')],
  japandi: [p('Oak and clay', 'cream', 'oak', 'white', 'linen', 'oak', 'black-metal', 'warm'), p('Sage', 'sage', 'bleached', 'cream', 'fabric-beige', 'walnut', 'black-metal', 'daylight'), p('Ink', 'greige', 'ebony', 'white', 'linen', 'ebony', 'black-metal', 'warm')],
  classic: [p('Cream', 'cream', 'walnut', 'white', 'fabric-beige', 'walnut', 'brass', 'warm'), p('Navy', 'navy', 'teak', 'white', 'leather-brown', 'teak', 'brass', 'warm'), p('Sage', 'sage', 'walnut', 'cream', 'linen', 'teak', 'brass', 'daylight')],
  bohemian: [p('Terracotta', 'cream', 'teak', 'white', 'velvet-green', 'teak', 'brass', 'warm'), p('Ochre', 'yellow', 'oak', 'cream', 'linen', 'teak', 'brass', 'daylight'), p('Blush', 'blush', 'bleached', 'white', 'fabric-beige', 'oak', 'brass', 'warm')],
};
/** In the order they are placed. Later ones may be left out when there is no room. */
export const PROGRAM_ITEMS: Record<Program, string[]> = {
  bedroom: ['bed-king', 'nightstand', 'nightstand', 'wardrobe', 'rug'], living: ['sofa-3', 'coffee-table', 'tv-unit', 'rug', 'armchair', 'floor-lamp', 'plant'], dining: ['dining-table', 'chair', 'chair', 'chair', 'chair', 'sideboard'],
  office: ['desk', 'office-chair', 'bookshelf', 'plant'], kitchen: ['counter', 'counter', 'stove', 'fridge', 'wall-cabinet'], bathroom: ['toilet', 'basin', 'bathtub', 'mirror'],
};
