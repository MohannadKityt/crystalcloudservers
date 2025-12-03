const request = require('supertest');
const app = require('../server');
const sqlite3 = require('sqlite3').verbose();
const path = require('path');

const testEmail = 'testuser@example.com';
const testPwd = 'password123';

describe('basic auth + usage flow', () => {
  let token;

  test('signup', async () => {
    const res = await request(app).post('/api/signup').send({ email: testEmail, password: testPwd });
    expect(res.statusCode).toBe(200);
    expect(res.body.token).toBeDefined();
  });

  test('login', async () => {
    const res = await request(app).post('/api/login').send({ email: testEmail, password: testPwd });
    expect(res.statusCode).toBe(200);
    expect(res.body.token).toBeDefined();
    token = res.body.token;
  });

  test('get usage (empty)', async () => {
    const res = await request(app).get('/api/usage').set('Authorization', 'Bearer ' + token);
    expect(res.statusCode).toBe(200);
    expect(res.body.bytes).toBeDefined();
    expect(res.body.pricePerGB).toBeDefined();
  });
});
