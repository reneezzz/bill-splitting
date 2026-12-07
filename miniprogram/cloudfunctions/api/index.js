// 云函数入口。小程序里所有读写都通过这一个函数：wx.cloud.callFunction({ name: "api", data: { action, ... } })
const cloud = require("wx-server-sdk");
const { createLogic } = require("./logic.js");
const { fetchLatestRates } = require("./rates.js");

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const handle = createLogic({ db, fetchLatestRates });

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext();
  return handle({ openid: OPENID }, event);
};
