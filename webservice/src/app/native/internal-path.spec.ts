import { describe, expect, it } from 'vitest';
import { internalPath } from './internal-path';

const ORIGIN = 'https://app.example.org';

describe('internalPath', () => {
  it('keeps path, query and fragment of own addresses', () => {
    expect(internalPath('/events/1?tab=chat', ORIGIN)).toBe('/events/1?tab=chat');
    expect(internalPath('https://app.example.org/register#abc123', ORIGIN)).toBe('/register#abc123');
  });

  it('rejects foreign and broken addresses', () => {
    expect(internalPath('https://evil.example.org/events', ORIGIN)).toBeNull();
    expect(internalPath('//evil.example.org/events', ORIGIN)).toBeNull();
    expect(internalPath('/\\evil.example.org', ORIGIN)).toBeNull();
    expect(internalPath('javascript:alert(1)', ORIGIN)).toBeNull();
    expect(internalPath('http://', ORIGIN)).toBeNull();
    expect(internalPath(undefined, ORIGIN)).toBeNull();
  });
});
