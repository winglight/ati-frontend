import { parseNewsDateTimeLocalInput, formatNewsTimestamp, toNewsDateTimeLocalInputValue } from './newsTime.js';

const assert: (condition: unknown, message: string) => asserts condition = (condition, message) => {
  if (!condition) {
    throw new Error(message);
  }
};

const rendered = formatNewsTimestamp('2026-03-16T13:30:00Z');
assert(
  rendered.includes('2026') && rendered.includes('21') && rendered.includes('30'),
  'formatNewsTimestamp should render UTC timestamps in Asia/Shanghai'
);

const inputValue = toNewsDateTimeLocalInputValue('2026-03-16T13:30:00Z');
assert(
  inputValue === '2026-03-16T21:30',
  'toNewsDateTimeLocalInputValue should project timestamps into Asia/Shanghai'
);

const parsedInput = parseNewsDateTimeLocalInput('2026-03-16T21:30');
assert(
  parsedInput === '2026-03-16T13:30:00.000Z',
  'parseNewsDateTimeLocalInput should convert Asia/Shanghai wall-clock input back to UTC'
);

console.log('newsTime utilities tests passed');
