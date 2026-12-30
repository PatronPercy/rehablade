/**
Uso: npm run lint

- Detecta y Avisa sobre:
- Variables sin usar
- Sintaxis incorrecta 
- Indentación inconsistente
- Faltan punto y coma
*/

module.exports = {
    env: {
        node: true,
        es2021: true,
        browser: true,
    },
    extends: 'eslint:recommended',
    parserOptions: {
        ecmaVersion: 'latest',
        sourceType: 'script',
    },
    rules: {
        'no-unused-vars': ['warn', { argsIgnorePattern: '^_' }],
        'no-console': 'off',
        indent: ['error', 4],
        quotes: ['error', 'single', { avoidEscape: true }],
        semi: ['error', 'always'],
    },
    overrides: [
        {
            // Archivos de browser: globals cargados via CDN
            files: ['public/**/*.js'],
            globals: {
                THREE: 'readonly',
                io: 'readonly',
            },
        },
    ],
};
