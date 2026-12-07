// features/financial-reports/financial-reports.page.ts
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { NotificationService } from '../../shared/services/notification.service';
import { FinancialReportsService, ReportFilters, ReportRow } from './financial-reports.service';

import { PeriodFieldComponent } from '../../shared/components/period-field/period-field.component';
@Component({
  selector: 'app-financial-reports',
  standalone: true,
  imports: [CommonModule, FormsModule, PeriodFieldComponent],
  templateUrl: './financial-reports.page.html',
  styleUrl: './financial-reports.page.scss',
})
export class FinancialReportsPage implements OnInit {
  private service = inject(FinancialReportsService);
  private notify = inject(NotificationService);

  private readonly brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

  readonly loading = signal(false);
  readonly payables = signal<ReportRow[]>([]);
  readonly receivables = signal<ReportRow[]>([]);

  startDate = '';
  endDate = '';
  status = '';

  readonly statusOptions = [
    { value: '', label: 'Todos os status' },
    { value: 'Open', label: 'Em aberto' },
    { value: 'PartiallyPaid', label: 'Parcialmente pago/recebido' },
    { value: 'Paid', label: 'Pago/Recebido' },
    { value: 'Reconciled', label: 'Conciliado' },
    { value: 'Renegotiated', label: 'Renegociado' },
    { value: 'UnderReview', label: 'Em análise' },
    { value: 'Returned', label: 'Devolvido' },
    { value: 'Cancelled', label: 'Cancelado' },
  ];

  readonly rows = computed(() =>
    [...this.payables(), ...this.receivables()].sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '')),
  );

  // Card #803: os cartões ignoravam títulos pagos em parte, renegociados e conciliados, e o
  // saldo somava até os cancelados. Agora, somando em centavos:
  //  - em aberto = o que falta liquidar dos títulos Em aberto / Parcial / Vencido;
  //  - pago/recebido = o que já foi baixado (inclui parcial e conciliado);
  //  - saldo = títulos válidos (sem cancelados e sem a origem renegociada, cujo saldo
  //    migrou para o novo título).
  private static readonly OPEN = ['Open', 'PartiallyPaid', 'Overdue'];
  private static readonly SETTLED_FULL = ['Paid', 'Reconciled'];
  private static readonly OUT = ['Cancelled', 'Renegotiated'];

  private cents(list: number[]): number { return list.reduce((a, v) => a + Math.round(v * 100), 0) / 100; }
  private openOf(list: ReportRow[]): number {
    return this.cents(list.filter(r => FinancialReportsPage.OPEN.includes(r.status)).map(r => Math.max(0, r.value - r.settled)));
  }
  private settledOf(list: ReportRow[]): number {
    return this.cents(list.filter(r => r.status !== 'Cancelled')
      .map(r => (FinancialReportsPage.SETTLED_FULL.includes(r.status) && !r.settled ? r.value : r.settled)));
  }
  private totalOf(list: ReportRow[]): number {
    return this.cents(list.filter(r => !FinancialReportsPage.OUT.includes(r.status)).map(r => r.value));
  }

  readonly payOpen  = computed(() => this.openOf(this.payables()));
  readonly payPaid  = computed(() => this.settledOf(this.payables()));
  readonly recOpen  = computed(() => this.openOf(this.receivables()));
  readonly recPaid  = computed(() => this.settledOf(this.receivables()));
  readonly balance  = computed(() => this.totalOf(this.receivables()) - this.totalOf(this.payables()));

  ngOnInit(): void { this.apply(); }

  apply(): void {
    this.loading.set(true);
    const filters: ReportFilters = { startDate: this.startDate, endDate: this.endDate, status: this.status };
    this.service.load(filters).subscribe({
      next: data => {
        this.payables.set(data.payables);
        this.receivables.set(data.receivables);
        this.loading.set(false);
      },
      error: () => { this.loading.set(false); this.notify.error('Não foi possível carregar o relatório.'); },
    });
  }

  clear(): void {
    this.startDate = ''; this.endDate = ''; this.status = '';
    this.apply();
  }

  money(v: number): string { return this.brl.format(v || 0); }

  statusLabel(s: string): string {
    const map: Record<string, string> = {
      Open: 'Em aberto', Paid: 'Pago/Recebido', UnderReview: 'Em análise',
      Returned: 'Devolvido', Cancelled: 'Cancelado', Reconciled: 'Conciliado',
      // card #720 (FN-08): status das baixas parciais/renegociação apareciam em inglês
      PartiallyPaid: 'Parcialmente pago', Renegotiated: 'Renegociado', Overdue: 'Vencido',
    };
    return map[s] ?? s;
  }

  exportPayables(): void {
    this.service.exportPayables({ startDate: this.startDate, endDate: this.endDate, status: this.status }).subscribe({
      next: b => this.download(b, 'contas-a-pagar'),
      error: () => this.notify.error('Erro ao exportar contas a pagar.'),
    });
  }
  exportReceivables(): void {
    this.service.exportReceivables({ startDate: this.startDate, endDate: this.endDate, status: this.status }).subscribe({
      next: b => this.download(b, 'contas-a-receber'),
      error: () => this.notify.error('Erro ao exportar contas a receber.'),
    });
  }

  private download(blob: Blob, name: string): void {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${name}_${new Date().toISOString().slice(0, 10)}.xlsx`;
    link.click();
    URL.revokeObjectURL(url);
  }
}
