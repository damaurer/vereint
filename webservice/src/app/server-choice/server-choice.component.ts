import { DOCUMENT } from '@angular/common';
import { Component, ElementRef, afterNextRender, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslatePipe } from '../i18n';
import { LegalLinksComponent } from '../legal/legal-links.component';
import { NATIVE_PLUGINS } from '../native/native-plugins.token';
import { isNativeApp, isStandalone } from '../pwa/platform';
import { SERVER_COOKIE, parseServerAddress, rememberedServer } from './server-address';

const YEAR_SECONDS = 365 * 24 * 60 * 60;

/**
 * Anderen Vereint-Server wählen (`/server`), erreichbar von der Anmeldeseite.
 *
 * In der nativen App übernimmt das deren eigene Auswahl: Sie kann jeden Server
 * selbst laden. Im Browser und in der PWA gehört diese Seite fest zu ihrer
 * Adresse; hier merkt sich ein Cookie den anderen Server, und die Seite führt
 * dorthin. Es wird nur weitergeleitet, nichts übertragen.
 */
@Component({
  selector: 'app-server-choice',
  imports: [FormsModule, TranslatePipe, LegalLinksComponent],
  styleUrl: '../auth/auth-status.component.css',
  template: `
    <div class="vereint-shell">
      <aside class="vereint-brand" aria-hidden="true">
        <div class="vereint-brand-inner">
          <img src="vereint-logo-mono.svg" alt="" class="vereint-brand-logo" width="440" height="140" />
          <p class="vereint-brand-claim">{{ 'auth.status.brandClaim' | t }}</p>
          <p class="vereint-brand-sub">{{ 'auth.status.brandSub' | t }}</p>
        </div>
        <div class="vereint-brand-nodes"></div>
      </aside>

      <main class="vereint-main">
        <header class="vereint-mobile-header">
          <span class="vereint-mobile-brand">
            <img src="vereint-logo.svg" alt="vereint" class="vereint-logo vereint-logo-light" width="440" height="140" />
            <img src="vereint-logo-mono.svg" alt="vereint" class="vereint-logo vereint-logo-dark" width="440" height="140" />
          </span>
        </header>

        <section class="vereint-card" aria-labelledby="server-title">
          <div class="vereint-card-header">
            <div class="vereint-card-heading">
              <p class="vereint-eyebrow">{{ 'serverChoice.eyebrow' | t }}</p>
              <h1 class="vereint-title" id="server-title">{{ 'serverChoice.title' | t }}</h1>
            </div>
          </div>

          <div class="vereint-card-body">
            @if (remembered(); as server) {
              <p class="vereint-subtitle">{{ 'serverChoice.remembered' | t: { host: hostOf(server) } }}</p>
              <div class="login-form">
                <button type="button" id="server-continue" (click)="open(server)">
                  {{ 'serverChoice.continue' | t: { host: hostOf(server) } }}
                </button>
              </div>
              <p class="open-own">
                <button type="button" id="server-other" (click)="remembered.set(null)">
                  {{ 'serverChoice.other' | t }}
                </button>
              </p>
            } @else {
              <p class="vereint-subtitle">{{ 'serverChoice.intro' | t }}</p>
              <form (ngSubmit)="submit()" novalidate>
                <label class="member-field">
                  <span>{{ 'serverChoice.address' | t }}</span>
                  <input
                    #address
                    name="server"
                    type="url"
                    inputmode="url"
                    autocomplete="off"
                    autocapitalize="none"
                    spellcheck="false"
                    maxlength="300"
                    placeholder="verein.example.org"
                    [attr.aria-invalid]="invalid()"
                    [attr.aria-describedby]="invalid() ? 'server-error' : null"
                    [(ngModel)]="input"
                    (ngModelChange)="invalid.set(false)"
                  />
                </label>
                @if (invalid()) {
                  <div class="state-card state-error login-error" id="server-error" role="alert">
                    <span>{{ 'serverChoice.invalid' | t }}</span>
                  </div>
                }
                <div class="login-form">
                  <button type="submit">{{ 'serverChoice.submit' | t }}</button>
                </div>
              </form>
            }
            @if (standalone()) {
              <p class="vereint-subtitle">{{ 'serverChoice.pwaHint' | t }}</p>
            }
            <p class="open-own">
              <a href="/api/auth/login" id="server-stay" (click)="forget()">
                {{ 'serverChoice.stay' | t: { host: ownHost() } }}
              </a>
            </p>
          </div>
        </section>

        <app-legal-links />
      </main>
    </div>
  `,
})
export class ServerChoiceComponent {
  private readonly document = inject(DOCUMENT);
  private readonly plugins = inject(NATIVE_PLUGINS);
  private readonly address = viewChild<ElementRef<HTMLInputElement>>('address');

  protected input = '';
  protected readonly invalid = signal(false);
  protected readonly remembered = signal<string | null>(null);
  protected readonly standalone = signal(false);
  protected readonly ownHost = computed(() => this.document.location?.host ?? '');

  constructor() {
    afterNextRender(() => {
      if (isNativeApp()) {
        void this.plugins()
          .then(({ VereintServer }) => VereintServer.choose())
          .catch(() => undefined);
        return;
      }
      this.remembered.set(rememberedServer(this.document.cookie));
      this.standalone.set(isStandalone());
    });
  }

  protected hostOf(server: string): string {
    return new URL(server).host;
  }

  protected submit(): void {
    const server = parseServerAddress(this.input);
    if (!server) {
      this.invalid.set(true);
      this.address()?.nativeElement.focus();
      return;
    }
    if (server === this.document.location.origin) {
      this.forget();
      this.goTo('/api/auth/login');
      return;
    }
    this.writeCookie(encodeURIComponent(server), YEAR_SECONDS);
    this.open(server);
  }

  protected open(server: string): void {
    this.goTo(`${server}/`);
  }

  protected forget(): void {
    this.writeCookie('', 0);
  }

  /** In Tests ersetzt. */
  protected goTo(url: string): void {
    this.document.location.assign(url);
  }

  private writeCookie(value: string, maxAge: number): void {
    const secure = this.document.location.protocol === 'https:' ? '; Secure' : '';
    this.document.cookie = `${SERVER_COOKIE}=${value}; Path=/; Max-Age=${maxAge}; SameSite=Lax${secure}`;
  }
}
