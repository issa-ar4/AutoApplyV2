import { afterEach, describe, expect, it } from 'vitest';
import { harness, type Harness } from '../http/test/harness.ts';
import { fixtureText, savedRoutes } from '../jobs/test/fake-web.ts';
import { FakeLlmClient } from '../llm/fake.ts';
import { boardRoot, pageLinks } from './resolver.ts';

describe('pageLinks', () => {
  it('resolves relative links, drops fragments and non-web links', () => {
    const html = `<a href="/careers/a#x">A</a> <a href='https://jobs.example/b'>B</a>
      <a href="mailto:hr@example.com">mail</a> <a href="/careers/a">again</a> <a href="/p?x=1&amp;y=2">q</a>`;
    expect(pageLinks(html, 'https://www.example.com/careers')).toEqual([
      'https://www.example.com/careers/a',
      'https://jobs.example/b',
      'https://www.example.com/p?x=1&y=2',
    ]);
  });

  it('builds board root links the posting reader knows', () => {
    expect(boardRoot({ board: 'greenhouse', token: 'acme' })).toBe(
      'https://boards.greenhouse.io/acme',
    );
    expect(boardRoot({ board: 'lever', token: 'acme', eu: true })).toBe(
      'https://jobs.eu.lever.co/acme',
    );
    expect(boardRoot({ board: 'ashby', token: 'acme' })).toBe('https://jobs.ashbyhq.com/acme');
  });
});

describe('CompanyResolver', () => {
  let t: Harness;
  afterEach(() => t.close());

  const request = { action: { kind: 'company_jobs' as const, companies: 1 }, inputs: {} };

  it("won't take a board named after the first word when the board is someone else's", async () => {
    // A Greenhouse board at "northwind" that belongs to Northwind Robotics, not Northwind Shipping.
    const fake = new FakeLlmClient().enqueueJson(
      { careersUrl: null, note: 'No careers page.' },
      { webSearches: 1 },
    );
    t = await harness(
      savedRoutes({
        'https://boards-api.greenhouse.io/v1/boards/northwind': {
          body: fixtureText('boards/greenhouse-northwindrobotics.json'),
        },
      }),
      { fake },
    );
    const estimateId = await t.confirmed(request);
    const result = await t.services.companies.resolve('Northwind Shipping', {
      estimateId,
      request,
    });
    expect(result).toMatchObject({ status: 'not_found', webSearches: 1, links: [] });
    // The one search asked about this company only, with search capped at one use.
    const sent = fake.requests[0];
    expect(JSON.stringify(sent?.messages)).toContain('<company>\\nNorthwind Shipping\\n</company>');
    expect(sent?.tools).toEqual([{ type: 'web_search_20260318', name: 'web_search', max_uses: 1 }]);
  });

  it('takes a Greenhouse board whose own name matches, with no search', async () => {
    const fake = new FakeLlmClient();
    t = await harness(savedRoutes(), { fake });
    const estimateId = await t.confirmed(request);
    const result = await t.services.companies.resolve('Northwind Robotics Inc.', {
      estimateId,
      request,
    });
    expect(result).toMatchObject({
      status: 'board',
      board: { board: 'greenhouse', token: 'northwindrobotics' },
      links: ['https://boards.greenhouse.io/northwindrobotics'],
      webSearches: 0,
    });
    expect(fake.callCount).toBe(0);
  });

  it('ignores a search answer that points at a job aggregator or a non-https page', async () => {
    const fake = new FakeLlmClient()
      .enqueueJson({ careersUrl: 'https://www.linkedin.com/company/acme/jobs', note: '' })
      .enqueueJson({ careersUrl: 'http://acme.example/careers', note: '' });
    t = await harness(savedRoutes(), { fake });
    const twice = { action: { kind: 'company_jobs' as const, companies: 2 }, inputs: {} };
    const estimateId = await t.confirmed(twice);
    for (const company of ['Acme Anvils', 'Acme Rockets']) {
      const result = await t.services.companies.resolve(company, { estimateId, request: twice });
      expect(result.status).toBe('not_found');
    }
  });
});
