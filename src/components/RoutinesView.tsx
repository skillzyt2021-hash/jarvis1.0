import { useState } from "react";
import { Play, Plus, Trash2 } from "lucide-react";
import type { Routine } from "../types";

interface RoutinesViewProps {
  routines: Routine[];
  runningRoutineId: string | null;
  onRunRoutine: (routine: Routine) => void;
  onAddRoutine: (routine: Routine) => void;
  onDeleteRoutine: (id: string) => void;
}

export function RoutinesView({
  routines,
  runningRoutineId,
  onRunRoutine,
  onAddRoutine,
  onDeleteRoutine,
}: RoutinesViewProps) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [commandsText, setCommandsText] = useState(
    "turn on the plug\nmake the bulb white at 80 percent\nset volume to 45"
  );

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const lines = commandsText
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    if (!name.trim() || lines.length === 0) return;
    onAddRoutine({
      id: `rt-${Date.now()}`,
      name: name.trim(),
      description: description.trim() || `${lines.length} chained commands.`,
      steps: lines.map((cmd, i) => ({
        id: `st-${Date.now()}-${i}`,
        command: cmd,
        label: cmd,
      })),
    });
    setName("");
    setDescription("");
    setCommandsText("");
  };

  return (
    <div className="h-full overflow-y-auto apple-scroll px-5 sm:px-8 py-6">
      <div className="max-w-5xl mx-auto space-y-6 animate-apple-in">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[var(--text-primary)]">
            Routines
          </h1>
          <p className="text-sm text-[var(--text-secondary)] mt-1">
            Run chained commands with one click or say the routine name aloud.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {routines.map((rt) => {
            const running = runningRoutineId === rt.id;
            return (
              <div key={rt.id} className="apple-card rounded-2xl p-5 flex flex-col justify-between gap-4">
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h2 className="text-base font-semibold text-[var(--text-primary)]">{rt.name}</h2>
                      <p className="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed">
                        {rt.description}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onDeleteRoutine(rt.id)}
                      aria-label={`Delete ${rt.name}`}
                      className="p-1.5 text-[var(--text-tertiary)] hover:text-rose-500 transition cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="mt-3 pt-3 border-t border-[var(--border)] space-y-1">
                    {rt.steps.map((step, i) => (
                      <p key={step.id} className="text-xs text-[var(--text-secondary)]">
                        <span className="font-mono-num text-[var(--text-tertiary)] mr-2">{i + 1}.</span>
                        {step.label}
                      </p>
                    ))}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={running}
                  onClick={() => onRunRoutine(rt)}
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-sm font-semibold text-white transition hover:brightness-110 disabled:opacity-50 cursor-pointer"
                  style={{ background: "var(--accent)" }}
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>{running ? "Running..." : `Run ${rt.name}`}</span>
                </button>
              </div>
            );
          })}
        </div>

        <section className="apple-card rounded-2xl p-5 space-y-4">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">New Routine</h2>
          <form onSubmit={handleCreate} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Routine name"
                className="px-3.5 py-2.5 rounded-xl bg-[var(--surface-subtle)] border border-[var(--border)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
              />
              <input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Short description"
                className="px-3.5 py-2.5 rounded-xl bg-[var(--surface-subtle)] border border-[var(--border)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
              />
            </div>
            <textarea
              rows={3}
              value={commandsText}
              onChange={(e) => setCommandsText(e.target.value)}
              placeholder={"turn on the plug\nplay Passionfruit by Drake"}
              className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--surface-subtle)] border border-[var(--border)] text-sm font-mono-num text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold text-white transition hover:brightness-110 cursor-pointer"
              style={{ background: "var(--accent)" }}
            >
              <Plus className="w-4 h-4" />
              <span>Save Routine</span>
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}
