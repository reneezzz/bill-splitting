// 内存里的假云数据库，只实现云函数用到的那几个方法，用来在本地测试 logic.js。
const CMD = Symbol("cmd");

function clone(x) {
  return x === undefined ? x : JSON.parse(JSON.stringify(x));
}

function matches(doc, cond) {
  return Object.entries(cond).every(([k, v]) => {
    const val = doc[k];
    if (v && v[CMD] === "in") return v.values.includes(val);
    if (Array.isArray(val)) return val.includes(v);
    return val === v;
  });
}

function applyUpdate(doc, data) {
  for (const [path, v] of Object.entries(data)) {
    const keys = path.split(".");
    let target = doc;
    for (const k of keys.slice(0, -1)) target = target[k] = target[k] || {};
    const last = keys[keys.length - 1];
    if (v && v[CMD] === "push") target[last] = [...(target[last] || []), ...clone(v.values)];
    else if (v && v[CMD] === "addToSet") {
      const arr = target[last] || [];
      target[last] = arr.includes(v.value) ? arr : [...arr, v.value];
    } else target[last] = clone(v);
  }
}

function createMockDb({ precreate = true } = {}) {
  const store = new Map();
  let seq = 0;
  const notExist = () => {
    const e = new Error("collection not exist");
    e.errMsg = "DATABASE_COLLECTION_NOT_EXIST";
    return e;
  };
  const col = (name) => {
    if (!store.has(name)) throw notExist();
    return store.get(name);
  };
  if (precreate) for (const n of ["users", "activities", "expenses", "meta"]) store.set(n, new Map());

  function query(name, cond = {}, order = null, skipN = 0, limitN = 100) {
    return {
      where: (c) => query(name, c, order, skipN, limitN),
      orderBy: (field, dir) => query(name, cond, { field, dir }, skipN, limitN),
      skip: (n) => query(name, cond, order, n, limitN),
      limit: (n) => query(name, cond, order, skipN, Math.min(n, 100)),
      async get() {
        let rows = [...col(name).values()].filter((d) => matches(d, cond)).map(clone);
        if (order) {
          rows.sort((a, b) => (a[order.field] > b[order.field] ? 1 : a[order.field] < b[order.field] ? -1 : 0));
          if (order.dir === "desc") rows.reverse();
        }
        return { data: rows.slice(skipN, skipN + limitN) };
      },
    };
  }

  return {
    store,
    command: {
      in: (values) => ({ [CMD]: "in", values }),
      push: (values) => ({ [CMD]: "push", values: Array.isArray(values) ? values : [values] }),
      addToSet: (value) => ({ [CMD]: "addToSet", value }),
    },
    async createCollection(name) {
      if (store.has(name)) throw new Error("exists");
      store.set(name, new Map());
    },
    collection(name) {
      return {
        ...query(name),
        doc(id) {
          return {
            async get() {
              const d = col(name).get(id);
              if (!d) throw new Error("document does not exist");
              return { data: clone(d) };
            },
            async set({ data }) {
              if ("_id" in data) throw new Error("set data must not contain _id");
              col(name).set(id, { _id: id, ...clone(data) });
            },
            async update({ data }) {
              const d = col(name).get(id);
              if (!d) throw new Error("document does not exist");
              applyUpdate(d, data);
            },
            async remove() {
              col(name).delete(id);
            },
          };
        },
        async add({ data }) {
          const id = `id${++seq}`;
          col(name).set(id, { _id: id, ...clone(data) });
          return { _id: id };
        },
      };
    },
  };
}

module.exports = { createMockDb };
