import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { TranslatePipe } from '../i18n';
import { IconComponent } from './icon.component';
import { ToastService } from './toast.service';

/**
 * Zeigt die Meldungen des [ToastService] an. Einmal in der App-Wurzel
 * eingebunden, damit die Rückmeldung auf jeder Seite und über Dialogen sichtbar ist.
 */
@Component({
  selector: 'vereint-toast-host',
  standalone: true,
  imports: [IconComponent, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ui-toasts" aria-live="polite" aria-atomic="false">
      @for (toast of service.toasts(); track toast.id) {
        <div
          class="ui-toast"
          [class.ui-toast-success]="toast.kind === 'success'"
          [class.ui-toast-error]="toast.kind === 'error'"
          [attr.role]="toast.kind === 'error' ? 'alert' : 'status'"
          [attr.data-testid]="'toast-' + toast.kind"
        >
          <vereint-icon class="ui-toast-icon" [name]="toast.kind === 'error' ? 'alert' : 'check'" [size]="18" />
          <span class="ui-toast-text">{{ toast.text }}</span>
          <button type="button" class="ui-toast-close" [attr.aria-label]="'common.close' | t" (click)="service.dismiss(toast.id)">
            <vereint-icon name="close" [size]="16" />
          </button>
        </div>
      }
    </div>
  `,
})
export class ToastHostComponent {
  protected readonly service = inject(ToastService);
}
