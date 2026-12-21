import { openDatabase, type DbHandle } from '../client.ts';
import { upsertJob, type NewJob } from '../repos/jobs.ts';

/** A fresh, fully migrated in-memory database. */
export function memoryDb(): DbHandle {
  return openDatabase(':memory:');
}

/** An invented job posting; override any field. */
export function fakeJob(overrides: Partial<NewJob> = {}): NewJob {
  return {
    url: 'https://boards.greenhouse.io/northwindrobotics/jobs/1001',
    canonicalUrl: 'https://boards.greenhouse.io/northwindrobotics/jobs/1001',
    board: 'greenhouse',
    company: 'Northwind Robotics',
    companyDomain: 'northwind-robotics.example',
    title: 'Data Analyst',
    location: 'Toronto, ON',
    ...overrides,
  };
}

export function addJob(handle: DbHandle, overrides: Partial<NewJob> = {}) {
  return upsertJob(handle.db, fakeJob(overrides)).job;
}
