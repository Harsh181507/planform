import Link from 'next/link';
import { PlanVolume } from '@/components/plan-volume';
import { Button } from '@/components/ui/button';
import { Wordmark } from '@/components/wordmark';

const STAGES = [
  { name: 'Upload and check', state: 'Available now', text: 'Plans as PNG, JPEG, WebP, PDF or DXF, and room photos. Each file is opened, measured and checked for blur, low contrast and rotation.' },
  { name: 'Plan to 3D', state: 'Available now', text: 'Walls, doors and windows are found on your drawing and scaled by a distance you confirm. You correct them on the plan, then build a 3D model and download it as GLB.' },
  { name: 'Walkthrough and editor', state: 'Available now', text: 'Walk the space in first person with solid walls. Place furniture, change finishes, openings and lighting, undo anything and keep versions.' },
  { name: 'Photos to 3D', state: 'Available now', text: 'One photo gives an approximate room. Several overlapping photos give a better shape, and one distance you measure makes the sizes real.' },
  { name: 'Redesign by description', state: 'Available now', text: 'Describe a change in words, compare variations in 3D and apply the one you like. Walls, doors and windows stay where they are.' },
];

export default function Landing() {
  return (
    <div className="mx-auto max-w-7xl px-5 sm:px-8">
      <header className="flex flex-wrap items-center justify-between gap-4 py-6">
        <Wordmark />
        <nav className="flex items-center gap-2">
          <Button asChild variant="ghost" size="sm"><Link href="/login">Sign in</Link></Button>
          <Button asChild variant="outline" size="sm"><Link href="/register">Create account</Link></Button>
        </nav>
      </header>
      <main>
        <section className="grid items-center gap-10 py-8 lg:grid-cols-[5fr_7fr] lg:py-14">
          <div className="grid justify-items-start gap-7">
            <h1 className="text-5xl xl:text-6xl">Floor plans you can walk into.</h1>
            <p className="max-w-[46ch] text-lg text-muted">
              Planform is building 3D spaces from drawings and photos, with every dimension traced to its source.
              An estimate is always labelled as one.
            </p>
            <Button asChild size="lg"><Link href="/register">Start a project</Link></Button>
          </div>
          <PlanVolume />
        </section>
        <section className="border-t border-line py-16">
          <h2 className="text-3xl">What works today</h2>
          <ul className="mt-8">
            {STAGES.map((s) => (
              <li key={s.name} className="grid gap-x-8 gap-y-1 border-t border-line py-5 first:border-t-0 md:grid-cols-[15rem_1fr_9rem]">
                <h3 className="text-lg">{s.name}</h3>
                <p className="max-w-[62ch] text-muted">{s.text}</p>
                <p className={s.state === 'Available now' ? 'text-good md:text-right' : 'text-muted md:text-right'}>{s.state}</p>
              </li>
            ))}
          </ul>
        </section>
      </main>
    </div>
  );
}
