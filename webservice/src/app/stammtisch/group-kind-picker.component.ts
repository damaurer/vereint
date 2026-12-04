import { Component, input, model } from '@angular/core';
import type { GroupKind } from '../auth/auth.types';
import { TranslatePipe } from '../i18n';
import { GROUP_KINDS } from './group-kind';

/**
 * Auswahl der Gruppenart: alles, ohne Guthaben oder Light (nur Chat, Events
 * und Moments). Wird beim Eröffnen, in der Plattformverwaltung und in den
 * Gruppeneinstellungen verwendet.
 */
@Component({
  selector: 'vereint-group-kind-picker',
  imports: [TranslatePipe],
  template: `
    <fieldset class="kind-picker" [disabled]="disabled()">
      <legend class="kind-legend">{{ 'stammtisch.kind.label' | t }}</legend>
      @for (option of kinds; track option) {
        <label class="kind-option" [class.is-active]="value() === option" [attr.data-testid]="'group-kind-' + option">
          <input
            type="radio"
            [name]="name()"
            [value]="option"
            [checked]="value() === option"
            (change)="value.set(option)"
          />
          <span class="kind-text">
            <strong>{{ 'stammtisch.kind.' + option + '.title' | t }}</strong>
            <span class="kind-desc">{{ 'stammtisch.kind.' + option + '.desc' | t }}</span>
          </span>
        </label>
      }
    </fieldset>
  `,
  styles: [
    `
      .kind-picker {
        display: grid;
        gap: 0.5rem;
        margin: 0;
        padding: 0;
        border: 0;
        min-width: 0;
      }

      .kind-legend {
        padding: 0;
        margin-bottom: 0.25rem;
        font-weight: 600;
      }

      .kind-option {
        display: flex;
        align-items: flex-start;
        gap: 0.6rem;
        padding: 0.65rem 0.8rem;
        border: 1px solid var(--color-border);
        border-radius: var(--radius-md, 0.75rem);
        background: var(--color-surface);
        cursor: pointer;
      }

      .kind-option.is-active {
        border-color: var(--color-primary);
        box-shadow: 0 0 0 1px var(--color-primary);
      }

      .kind-option input {
        margin-top: 0.2rem;
        accent-color: var(--color-primary);
      }

      .kind-text {
        display: grid;
        gap: 0.15rem;
        min-width: 0;
      }

      .kind-desc {
        color: var(--color-text-muted);
        font-size: 0.9rem;
      }
    `,
  ],
})
export class GroupKindPickerComponent {
  /** Gewählte Gruppenart (Zwei-Wege-Bindung). */
  readonly value = model<GroupKind>('full');
  /** Name der Radiogruppe; je Formular eindeutig. */
  readonly name = input('groupKind');
  readonly disabled = input(false);

  protected readonly kinds = GROUP_KINDS;
}
