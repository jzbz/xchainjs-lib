// dcr-ts (via @xchainjs/xchain-decred) depends on ESM-only @noble/* and @scure/* 2.x packages.
// Target ES2020 so TypeScript does not rewrite BigInt operations.
const esmDependencies = ['@noble/hashes', '@noble/curves', '@scure/bip39'].join('|')

const tsJestOptions = {
  diagnostics: {
    exclude: ['**/node_modules/**'],
  },
  tsconfig: {
    allowJs: true,
    esModuleInterop: true,
    module: 'commonjs',
    target: 'ES2020',
  },
}

export default {
  preset: 'ts-jest',
  testEnvironment: 'node',
  testPathIgnorePatterns: ['<rootDir>/node_modules', '<rootDir>/lib'],
  testTimeout: 60000,
  transform: {
    '^.+\\.tsx?$': ['ts-jest', tsJestOptions],
    [`/node_modules/(?:.*/)?(?:${esmDependencies})/.+\\.(?:cjs|js)$`]: ['ts-jest', tsJestOptions],
  },
  transformIgnorePatterns: [`/node_modules/(?!.*(?:${esmDependencies})(?:/|$))`],
}
