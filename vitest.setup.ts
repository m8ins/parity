import '@testing-library/jest-dom'

// jsdom lacks ResizeObserver, which Radix uses to size its hidden form inputs.
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
