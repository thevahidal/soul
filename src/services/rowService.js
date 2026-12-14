const { apiConstants } = require('../constants');
const { quoteIdentifier, getTableColumns } = require('../utils/sql');

module.exports = (db) => {
  return {
    get(data) {
      const query = `SELECT ${data.distinct ? 'DISTINCT ' : ''}${
        data.schemaString || '*'
      } FROM ${data.tableName} ${data.extendString || ''} ${
        data.whereString || ''
      } ${data.groupString || ''} ${data.orderString || ''} LIMIT ? OFFSET ?`;

      const statement = db.prepare(query);
      const result = statement.all(
        ...data.whereStringValues,
        data.limit || apiConstants.DEFAULT_PAGE_LIMIT,
        data.page || apiConstants.DEFAULT_PAGE_INDEX,
      );

      return result;
    },

    getById(data) {
      const pks = data.pks.split(',');
      const placeholders = pks.map(() => '?').join(',');
      const query = `SELECT ${data.schemaString} FROM ${data.tableName} ${data.extendString} WHERE ${data.tableName}.${data.lookupField} in (${placeholders})`;
      const statement = db.prepare(query);
      const result = statement.all(...pks);
      return result;
    },

    getCount(data) {
      const from = `FROM ${data.tableName} ${data.whereString}`;
      let query = `SELECT COUNT(*) as total ${from}`;
      if (data.groupString) {
        query = `SELECT COUNT(*) as total FROM (SELECT 1 ${from} ${data.groupString})`;
      } else if (data.distinctString) {
        query = `SELECT COUNT(*) as total FROM (SELECT DISTINCT ${data.distinctString} ${from})`;
      }
      const statement = db.prepare(query);
      const result = statement.get(...data.whereStringValues).total;
      return result;
    },

    save(data) {
      const fieldNames = Object.keys(data.fields);
      const fieldsString = fieldNames
        .map((field) => quoteIdentifier(field))
        .join(', ');
      const valuesString = Object.values(data.fields);
      const placeholders = fieldNames.map(() => '?').join(',');

      let values = `(${fieldsString}) VALUES (${placeholders})`;
      if (fieldNames.length === 0) {
        values = 'DEFAULT VALUES';
      }

      const query = `INSERT INTO ${data.tableName} ${values}`;
      const statement = db.prepare(query);
      const result = statement.run(...valuesString);
      return result;
    },

    bulkWrite(data) {
      const { tableName, fields } = data;
      const fieldNames = Object.keys(fields[0]);
      const valueSets = fields.map((row) => Object.values(row));

      const placeholders = fieldNames.map(() => '?');
      const valuesString = valueSets
        .map(() => `(${placeholders.join(',')})`)
        .join(',');

      const query = `INSERT INTO ${tableName} (${fieldNames
        .map((field) => quoteIdentifier(field))
        .join(', ')}) VALUES ${valuesString}`;

      const statement = db.prepare(query);
      const result = statement.run(...valueSets.flat());
      return result;
    },

    update(data) {
      const pks = data.pks.split(',');
      const placeholders = pks.map(() => '?').join(',');
      const fieldNames = Object.keys(data.fields);
      const setString = fieldNames
        .map((field) => `${quoteIdentifier(field)} = ?`)
        .join(', ');
      const query = `UPDATE ${
        data.tableName
      } SET ${setString} WHERE ${quoteIdentifier(
        data.lookupField,
      )} in (${placeholders})`;
      const statement = db.prepare(query);
      const result = statement.run(...Object.values(data.fields), ...pks);
      return result;
    },

    delete(data) {
      const pks = data.pks.split(',');
      const placeholders = pks.map(() => '?').join(',');
      const query = `DELETE FROM ${data.tableName} WHERE ${quoteIdentifier(
        data.lookupField,
      )} in (${placeholders})`;
      const statement = db.prepare(query);
      const result = statement.run(...pks);
      return result;
    },

    getForeignKeyInfo(tableName, field) {
      const foreignKey = db
        .prepare('SELECT * FROM pragma_foreign_key_list(?)')
        .all(tableName)
        .find((fk) => fk.from === field);

      if (!foreignKey) {
        throw new Error(`Foreign key not found for field '${field}'`);
      }

      // REFERENCES is case-insensitive; permissions need the real table name.
      const joinedTableName = db
        .prepare('SELECT name FROM sqlite_master WHERE name = ? COLLATE NOCASE')
        .get(foreignKey.table).name;
      const joinedTableFields = getTableColumns(db, joinedTableName);

      return { foreignKey, joinedTableName, joinedTableFields };
    },
  };
};
