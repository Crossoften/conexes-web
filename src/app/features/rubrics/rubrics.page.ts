// Card #803: cadastro de rubricas. A rubrica é a categoria sintética de despesa do plano de
// trabalho, ligada a uma ou mais contas analíticas do plano de contas; o item do plano de
// aplicação escolhe a rubrica e, dentro dela, a conta (antes era o texto livre "Tipo de Despesa").
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { NotificationService } from '../../shared/services/notification.service';
import { Rubric, RubricAccount, RubricsService } from './rubrics.service';

@Component({
  selector: 'app-rubrics',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './rubrics.page.html',
  styleUrl: './rubrics.page.scss',
})
export class RubricsPage implements OnInit {
  private svc = inject(RubricsService);
  private notify = inject(NotificationService);

  readonly rubrics = signal<Rubric[]>([]);
  readonly accounts = signal<RubricAccount[]>([]);
  readonly loading = signal(false);
  readonly saving = signal(false);

  /** Formulário (novo ou edição). */
  readonly editing = signal<Rubric | 'new' | null>(null);
  form = { name: '', description: '', status: 'Active', accountIds: new Set<number>() };
  accountFilter = '';
  readonly filterRev = signal(0);

  readonly filteredAccounts = computed(() => {
    this.filterRev();
    const q = this.accountFilter.trim().toLowerCase();
    return q ? this.accounts().filter(a => `${a.code} ${a.title}`.toLowerCase().includes(q)) : this.accounts();
  });

  ngOnInit(): void {
    this.load();
    this.svc.analyticAccounts().subscribe({ next: v => this.accounts.set(v), error: () => this.accounts.set([]) });
  }

  load(): void {
    this.loading.set(true);
    this.svc.list().subscribe({
      next: v => { this.rubrics.set(v); this.loading.set(false); },
      error: () => { this.loading.set(false); this.notify.error('Não foi possível carregar as rubricas.'); },
    });
  }

  openNew(): void {
    this.form = { name: '', description: '', status: 'Active', accountIds: new Set() };
    this.accountFilter = '';
    this.editing.set('new');
  }

  openEdit(r: Rubric): void {
    this.form = { name: r.name, description: r.description ?? '', status: r.status, accountIds: new Set(r.accounts.map(a => a.id)) };
    this.accountFilter = '';
    this.editing.set(r);
  }

  close(): void { this.editing.set(null); }

  toggleAccount(id: number): void {
    const s = new Set(this.form.accountIds);
    s.has(id) ? s.delete(id) : s.add(id);
    this.form.accountIds = s;
  }

  save(): void {
    const name = this.form.name.trim();
    if (!name) { this.notify.error('Informe o nome da rubrica.'); return; }
    const payload = { name, description: this.form.description.trim() || null, status: this.form.status, accountPlanIds: [...this.form.accountIds] };
    const ed = this.editing();
    const req = ed && ed !== 'new' ? this.svc.update(ed.id, payload) : this.svc.create(payload);
    this.saving.set(true);
    req.subscribe({
      next: () => {
        this.saving.set(false);
        this.notify.success(ed && ed !== 'new' ? 'Rubrica atualizada.' : 'Rubrica cadastrada.');
        this.close();
        this.load();
      },
      error: err => {
        this.saving.set(false);
        const raw = err?.error?.message ?? 'Erro ao salvar a rubrica.';
        this.notify.error(Array.isArray(raw) ? raw.join(', ') : raw);
      },
    });
  }

  remove(r: Rubric): void {
    if (!window.confirm(`Excluir a rubrica "${r.name}"?`)) return;
    this.svc.remove(r.id).subscribe({
      next: () => { this.notify.success('Rubrica excluída.'); this.load(); },
      error: err => {
        const raw = err?.error?.message ?? 'Erro ao excluir a rubrica.';
        this.notify.error(Array.isArray(raw) ? raw.join(', ') : raw);
      },
    });
  }

  accountsTitle(r: Rubric): string {
    return r.accounts.map(a => `${a.code} — ${a.title}`).join('\n');
  }

  accountsLabel(r: Rubric): string {
    if (!r.accounts.length) return 'Nenhuma conta vinculada';
    const first = r.accounts.slice(0, 3).map(a => a.code).join(', ');
    return r.accounts.length > 3 ? `${first} e mais ${r.accounts.length - 3}` : first;
  }
}
