// Card #803: cadastro de rubricas do plano de trabalho (especificação de Convênios, 7.5).
import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import { environment } from '../../../environments/environment';

export interface RubricAccount { id: number; code: string; title: string; accountType?: string | null; }
export interface Rubric {
  id: number;
  name: string;
  description: string | null;
  status: 'Active' | 'Inactive' | 'Pending';
  accounts: RubricAccount[];
  itemsCount: number;
}
export interface RubricPayload { name: string; description?: string | null; status?: string; accountPlanIds: number[]; }

@Injectable({ providedIn: 'root' })
export class RubricsService {
  private http = inject(HttpClient);
  private base = `${environment.apiUrl}/v1/rubrics`;

  list(status?: string): Observable<Rubric[]> {
    return this.http.get<Rubric[]>(this.base, { params: status ? { status } : {} });
  }
  create(p: RubricPayload): Observable<Rubric> { return this.http.post<Rubric>(this.base, p); }
  update(id: number, p: Partial<RubricPayload>): Observable<Rubric> { return this.http.patch<Rubric>(`${this.base}/${id}`, p); }
  remove(id: number): Observable<unknown> { return this.http.delete(`${this.base}/${id}`); }

  /** Contas ANALÍTICAS do plano de contas (a árvore achatada). */
  analyticAccounts(): Observable<RubricAccount[]> {
    return this.http.get<any[]>(`${environment.apiUrl}/v1/account-plan/tree`).pipe(map(res => {
      const out: RubricAccount[] = [];
      const walk = (list: any[]) => {
        for (const n of list ?? []) {
          if (n.accountType === 'Analitica') out.push({ id: Number(n.id), code: String(n.code), title: String(n.title) });
          if (n.children?.length) walk(n.children);
        }
      };
      walk(res ?? []);
      return out;
    }));
  }
}
