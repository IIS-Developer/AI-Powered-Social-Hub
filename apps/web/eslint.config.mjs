import { defineConfig } from "eslint/config";
import nextCoreWebVitals from "eslint-config-next/core-web-vitals";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export default defineConfig([
    {
        ignores: ['public/**'],
    },
    {
        extends: [...nextCoreWebVitals],
    },
    {
        rules: {
            'no-empty': 'error',
            'no-undef': 'error',
            'react-hooks/set-state-in-effect': 'warn',
            'react-hooks/preserve-manual-memoization': 'warn',
            'no-restricted-imports': [
                'error',
                {
                    paths: [
                        {
                            name: 'antd',
                            importNames: ['Button', 'Select', 'Dropdown', 'Table', 'Modal', 'Drawer', 'Tabs', 'Tag', 'Badge', 'Input', 'Form'],
                            message: 'Import UI primitives from components/shared instead of directly from antd.',
                        },
                    ],
                },
            ],
        },
    },
    {
        files: ['src/components/shared/**/*.{js,jsx}', 'src/components/WhatsappQrConnectModal.jsx'],
        rules: {
            'no-restricted-imports': 'off',
        },
    },
]);
