import { silentLogger, type Logger } from './logger.js';

export interface Job {
  name: string;
  intervalMs: number;
  run(): Promise<unknown>;
}

/**
 * Exécution périodique des tâches de fond. Une tâche ne se chevauche jamais elle-même
 * (le passage suivant est programmé à la fin du précédent) ; une erreur est journalisée et
 * n'arrête ni la tâche ni les autres. `stop` attend la fin des passages en cours (arrêt
 * propre lors d'un déploiement : aucun envoi n'est coupé au milieu).
 */
export class JobRunner {
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly running = new Set<Promise<unknown>>();
  private stopped = false;

  constructor(
    private readonly jobs: readonly Job[],
    private readonly log: Logger = silentLogger,
  ) {}

  start(): void {
    this.stopped = false;
    // Démarrages décalés : pas de pic de requêtes au lancement.
    this.jobs.forEach((job, i) => this.schedule(job, 1000 + i * 500));
  }

  async stop(): Promise<void> {
    this.stopped = true;
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    await Promise.allSettled([...this.running]);
  }

  /** Exécute une tâche immédiatement (tests, outils). */
  async runOnce(name: string): Promise<unknown> {
    const job = this.jobs.find((j) => j.name === name);
    if (!job) throw new Error(`Tâche inconnue : ${name}`);
    return job.run();
  }

  private schedule(job: Job, delay: number) {
    if (this.stopped) return;
    this.timers.set(
      job.name,
      setTimeout(async () => {
        const started = Date.now();
        const run = job.run();
        this.running.add(run);
        try {
          const result = await run;
          if (result && typeof result === 'object' && hasWork(result)) {
            this.log.info({ job: job.name, result, ms: Date.now() - started }, 'tâche exécutée');
          }
        } catch (err) {
          this.log.error({ err, job: job.name }, 'tâche en échec');
        } finally {
          this.running.delete(run);
          this.schedule(job, job.intervalMs);
        }
      }, delay),
    );
  }
}

/** Ne journalise que les passages qui ont fait quelque chose. */
const hasWork = (result: object) =>
  Object.values(result).some((v) => typeof v === 'number' && v > 0);
