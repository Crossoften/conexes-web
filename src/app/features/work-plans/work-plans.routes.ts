import { Routes } from '@angular/router';
import { WorkPlansPage } from './work-plans.page';
import { WorkPlanNewPage } from './new/work-plan-new.page';

export const workPlansRoutes: Routes = [
  {
    path: '',
    component: WorkPlansPage
  },
  {
    path: 'new',
    component: WorkPlanNewPage
  },
  {
    path: ':id/edit',
    component: WorkPlanNewPage
  },
  // Card #803: o "Visualizar" da lista levava a um endereço inexistente (página 404).
  {
    path: ':id/view',
    component: WorkPlanNewPage
  }
];
