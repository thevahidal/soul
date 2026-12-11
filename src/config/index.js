const dotenv = require('dotenv');
const Joi = require('joi');
const path = require('path');

const { yargs } = require('../cli');

const { argv } = yargs;

dotenv.config({ path: argv.envpath || path.join(__dirname, '../../.env') });

const envVarsSchema = Joi.object()
  .keys({
    CORE_PORT: Joi.number().positive().default(8000),

    NODE_ENV: Joi.string()
      .valid('production', 'development', 'test')
      .default('production'),

    DB: Joi.string().required(),
    VERBOSE: Joi.string().valid('console', null).default(null),

    CORS_ORIGIN_WHITELIST: Joi.string().default('*'),
    AUTH: Joi.boolean(),

    RATE_LIMIT_ENABLED: Joi.boolean().default(false),
    RATE_LIMIT_WINDOW_MS: Joi.number().positive().default(1000),
    RATE_LIMIT_MAX_REQUESTS: Joi.number().positive().default(10),

    MAX_PAGE_LIMIT: Joi.number().integer().positive().default(1000),
    MAX_BATCH_OPERATIONS: Joi.number().integer().positive().default(100),
    WS_MAX_PAYLOAD_BYTES: Joi.number().integer().positive().default(65536),
    WS_MAX_CONNECTIONS_PER_IP: Joi.number().integer().positive().default(20),

    EXTENSIONS: Joi.string().default(null),

    COOKIE_SAMESITE: Joi.string().valid('lax', 'strict', 'none').default('lax'),
    COOKIE_SECURE: Joi.boolean().default(false),

    INITIAL_USER_USERNAME: Joi.string(),
    INITIAL_USER_PASSWORD: Joi.string(),

    TOKEN_SECRET: Joi.string(),
    ANON_ROLE: Joi.string(),
    ACCESS_TOKEN_EXPIRATION_TIME: Joi.string(),
    REFRESH_TOKEN_EXPIRATION_TIME: Joi.string(),
  })
  .unknown();

const env = {
  ...process.env,
};

if (argv.port) {
  env.CORE_PORT = argv.port;
}

if (argv.verbose) {
  env.VERBOSE = argv.verbose;
}

if (argv.database) {
  env.DB = argv.database;
}

if (argv.cors) {
  env.CORS_ORIGIN_WHITELIST = argv.cors;
}

if (argv.auth) {
  env.AUTH = argv.auth;
}

if (argv['rate-limit-enabled']) {
  env.RATE_LIMIT_ENABLED = argv['rate-limit-enabled'];
}

if (argv.tokensecret) {
  env.TOKEN_SECRET = argv.tokensecret;
}

if (argv.accesstokenexpirationtime) {
  env.ACCESS_TOKEN_EXPIRATION_TIME = argv.accesstokenexpirationtime;
}

if (argv.refreshtokenexpirationtime) {
  env.REFRESH_TOKEN_EXPIRATION_TIME = argv.refreshtokenexpirationtime;
}

if (argv.anonrole) {
  env.ANON_ROLE = argv.anonrole;
}

if (argv.initialuserusername) {
  env.INITIAL_USER_USERNAME = argv.initialuserusername;
}

if (argv.initialuserpassword) {
  env.INITIAL_USER_PASSWORD = argv.initialuserpassword;
}

const { value: envVars, error } = envVarsSchema
  .prefs({ errors: { label: 'key' } })
  .validate(env);

if (error) {
  throw new Error(`Config validation error: ${error.message}`);
}

module.exports = {
  env: envVars.NODE_ENV,

  isProduction: envVars.NODE_ENV === 'production',
  isDevelopment: envVars.NODE_ENV === 'development',
  isTest: envVars.NODE_ENV === 'test',

  port: argv.port || envVars.CORE_PORT,
  verbose: argv['verbose'] || envVars.VERBOSE,

  db: {
    filename: argv.database || envVars.DB || ':memory:',
  },
  cors: {
    origin: argv.cors?.split(',') ||
      envVars.CORS_ORIGIN_WHITELIST?.split(',') || ['*'],
  },

  auth: argv.auth || envVars.AUTH || false,
  tokenSecret: argv.tokensecret || envVars.TOKEN_SECRET || null,
  accessTokenExpirationTime:
    argv.accesstokenexpirationtime ||
    envVars.ACCESS_TOKEN_EXPIRATION_TIME ||
    '5H',
  refreshTokenExpirationTime:
    argv.refreshtokenexpirationtime ||
    envVars.REFRESH_TOKEN_EXPIRATION_TIME ||
    '3D',

  anonRole: argv.anonrole || envVars.ANON_ROLE || null,

  initialUserUsername:
    argv.initialuserusername || envVars.INITIAL_USER_USERNAME,
  initialUserPassword:
    argv.initialuserpassword || envVars.INITIAL_USER_PASSWORD,

  rateLimit: {
    enabled: argv['rate-limit-enabled'] || envVars.RATE_LIMIT_ENABLED,
    windowMs: envVars.RATE_LIMIT_WINDOW_MS,
    max: envVars.RATE_LIMIT_MAX_REQUESTS,
  },

  maxPageLimit: envVars.MAX_PAGE_LIMIT,
  maxBatchOperations: envVars.MAX_BATCH_OPERATIONS,
  websocket: {
    maxPayload: envVars.WS_MAX_PAYLOAD_BYTES,
    maxConnectionsPerIp: envVars.WS_MAX_CONNECTIONS_PER_IP,
  },

  extensions: {
    path: argv.extensions || envVars.EXTENSIONS,
  },

  cookie: {
    sameSite: envVars.COOKIE_SAMESITE,
    secure: envVars.COOKIE_SECURE,
  },
};
