/**
 * @type {import('jest').Config}
 */
module.exports = {
  rootDir: '.',
  testEnvironment: 'node',
  testRegex: '.*\\.spec\\.ts$',
  transform: { '^.+\\.(t|j)s$': '@swc/jest' },
  moduleFileExtensions: ['js', 'json', 'ts'],
  moduleNameMapper: { '^@/(.*)$': '<rootDir>/src/$1' },
  collectCoverageFrom: [
    'src/**/*.ts',
    '!src/**/__tests__/**',
    '!src/**/*.module.ts',
    '!src/main.ts',
    '!src/domain/ports/**',
  ],
  coverageDirectory: 'coverage',
  coverageThreshold: {
    'src/domain/**/*.ts': { lines: 90, branches: 90, functions: 90, statements: 90 },
  },
};
