// Lint rules for the site scripts. Each rule enforces something STYLE.md asks for.
import js from "@eslint/js";
import stylistic from "@stylistic/eslint-plugin";
import globals from "globals";

const ABBREVIATIONS = ["btn", "cb", "el", "err", "ev", "evt", "fn", "idx", "pax", "pos", "tmp", "val"];

const NO_PROMISE_CHAINS = {
  selector: "CallExpression[callee.property.name=/^(then|catch|finally)$/]",
  message: "Use async/await with try/catch instead of chaining promises.",
};
const NO_WINDOW_GLOBALS = {
  selector: "AssignmentExpression[left.object.name='window']",
  message: "Do not attach anything to window; export it from a module.",
};
const NO_INLINE_EXPORTS = {
  selector: "ExportNamedDeclaration[declaration]",
  message: "Export in a single list at the bottom of the file.",
};
const NO_DEFAULT_EXPORTS = {
  selector: "ExportDefaultDeclaration",
  message: "Use named exports.",
};
const NO_TOP_LEVEL_AWAIT = {
  selector: "AwaitExpression:not(:function *)",
  message: "Only app.js may use top-level await; it delays every module that imports this one.",
};

export default [
  { ignores: ["node_modules/"] },
  js.configs.recommended,
  {
    files: ["site/**/*.js"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: globals.browser,
    },
    plugins: { "@stylistic": stylistic },
    rules: {
      "curly": ["error", "all"],
      "no-var": "error",
      "prefer-const": "error",
      "eqeqeq": ["error", "always", { null: "ignore" }],
      "camelcase": ["error", { properties: "never", ignoreDestructuring: true }],
      "id-denylist": ["error", ...ABBREVIATIONS],
      "no-restricted-globals": ["error",
        { name: "sessionStorage", message: "Only filters.js touches storage." },
        { name: "localStorage", message: "Only filters.js touches storage." }],
      "no-restricted-syntax": ["error",
        NO_PROMISE_CHAINS, NO_WINDOW_GLOBALS, NO_INLINE_EXPORTS, NO_DEFAULT_EXPORTS, NO_TOP_LEVEL_AWAIT],

      "@stylistic/brace-style": ["error", "1tbs", { allowSingleLine: false }],
      "@stylistic/max-statements-per-line": ["error", { max: 1 }],
      "@stylistic/indent": ["error", 2, { ignoredNodes: ["ConditionalExpression"] }],
      "@stylistic/quotes": ["error", "double", { avoidEscape: true, allowTemplateLiterals: "always" }],
      "@stylistic/semi": ["error", "always"],
      "@stylistic/comma-dangle": ["error", "always-multiline"],
      "@stylistic/no-trailing-spaces": "error",
      "@stylistic/eol-last": "error",
    },
  },
  {
    files: ["site/filters.js"],
    rules: { "no-restricted-globals": "off" },
  },
  {
    files: ["site/constants.js"],
    rules: {
      "no-restricted-syntax": ["error", NO_PROMISE_CHAINS, NO_WINDOW_GLOBALS, NO_DEFAULT_EXPORTS, NO_TOP_LEVEL_AWAIT],
    },
  },
  {
    files: ["site/app.js"],
    rules: {
      "no-restricted-syntax": ["error", NO_PROMISE_CHAINS, NO_WINDOW_GLOBALS, NO_INLINE_EXPORTS, NO_DEFAULT_EXPORTS],
    },
  },
  {
    files: ["eslint.config.js"],
    languageOptions: { ecmaVersion: "latest", sourceType: "module" },
  },
];
