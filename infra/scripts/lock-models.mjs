// Writes infra/models.lock.json: exact revisions, sizes and SHA-256 of every model file. Run only to change model versions.
import { writeFileSync } from 'node:fs';

const MODELS = {
  depth: { repo: 'depth-anything/Depth-Anything-V2-Small-hf', license: 'Apache-2.0' },
  'depth-metric': { repo: 'depth-anything/Depth-Anything-V2-Metric-Indoor-Small-hf', license: 'UNSTATED', optional: true },
  sam2: { repo: 'facebook/sam2.1-hiera-tiny', license: 'Apache-2.0' },
  detector: { repo: 'IDEA-Research/grounding-dino-tiny', license: 'Apache-2.0' },
};
const KEEP = /^(config|preprocessor_config|processor_config|tokenizer|tokenizer_config|special_tokens_map|video_preprocessor_config)\.json$|^vocab\.txt$|^model\.safetensors$/;

const out = {};
for (const [name, m] of Object.entries(MODELS)) {
  const r = await fetch(`https://huggingface.co/api/models/${m.repo}?blobs=true`);
  if (!r.ok) throw new Error(`${m.repo}: ${r.status}`);
  const d = await r.json();
  out[name] = {
    ...m, revision: d.sha,
    files: d.siblings.filter((s) => KEEP.test(s.rfilename)).map((s) => ({ name: s.rfilename, size: s.size, ...(s.lfs ? { sha256: s.lfs.sha256 } : {}) })),
  };
}
writeFileSync(new URL('../models.lock.json', import.meta.url), JSON.stringify(out, null, 2) + '\n');
for (const [n, m] of Object.entries(out)) console.log(n, m.revision.slice(0, 10), `${Math.round(m.files.reduce((s, f) => s + f.size, 0) / 1e6)} MB`, m.files.map((f) => f.name).join(' '));
