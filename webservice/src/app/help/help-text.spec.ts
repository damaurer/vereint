import { describe, expect, it } from 'vitest';
import {
  editDistance,
  foldText,
  separableVerbStems,
  stem,
  synonymsOf,
  tokenize,
} from './help-text';

describe('Textaufbereitung der Hilfe', () => {
  it('vereinheitlicht Umlaute und Ersatzschreibweisen', () => {
    expect(foldText('Getränke')).toBe(foldText('Getraenke'));
    expect(foldText('Getränke')).toBe('getranke');
    expect(foldText('Größe')).toBe('grosse');
  });

  it('führt Wortformen auf denselben Stamm zurück', () => {
    expect(stem(foldText('Events'))).toBe(stem(foldText('Event')));
    expect(stem(foldText('aufladen'))).toBe(stem(foldText('Aufladen')));
    expect(stem(foldText('Käufe'))).toBe(stem(foldText('Kauf')));
    expect(stem(foldText('Zusagen'))).toBe(stem(foldText('zusage')));
  });

  it('lässt Füllwörter weg', () => {
    expect(tokenize('Wie kann ich mein Guthaben sehen?')).toEqual([stem('guthaben')]);
  });

  it('erkennt abgetrennte Vorsilben', () => {
    expect(separableVerbStems('wie melde ich mich an')).toContain(stem('anmelde'));
    expect(separableVerbStems('lade Geld auf')).toContain(stem('auflade'));
    expect(separableVerbStems('Guthaben')).toEqual([]);
  });

  it('kennt Synonyme in beide Richtungen, auch englische', () => {
    expect(synonymsOf(stem('geld'))).toContain(stem('guthaben'));
    expect(synonymsOf(stem('guthaben'))).toContain(stem('geld'));
    expect(synonymsOf(stem('money'))).toContain(stem('guthaben'));
  });

  it('misst Tippfehler inklusive vertauschter Buchstaben', () => {
    expect(editDistance('guthaben', 'guthabn', 2)).toBe(1);
    expect(editDistance('event', 'evnet', 2)).toBe(1);
    expect(editDistance('event', 'chat', 2)).toBe(3);
  });
});
