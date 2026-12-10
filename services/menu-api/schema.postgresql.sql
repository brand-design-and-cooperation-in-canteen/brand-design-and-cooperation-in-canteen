-- PostgreSQL 初始建表脚本，仅供新数据库使用。

BEGIN;

CREATE TABLE categories (
	id SERIAL NOT NULL, 
	name VARCHAR(40) NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (name)
);

CREATE TABLE users (
	id SERIAL NOT NULL, 
	username VARCHAR(40) NOT NULL, 
	display_name VARCHAR(60) NOT NULL, 
	password_hash VARCHAR(200) NOT NULL, 
	role VARCHAR(12) NOT NULL, 
	active BOOLEAN NOT NULL, 
	PRIMARY KEY (id), 
	CHECK (role IN ('customer','admin')), 
	UNIQUE (username)
);

CREATE TABLE dishes (
	id SERIAL NOT NULL, 
	category_id INTEGER NOT NULL, 
	name VARCHAR(80) NOT NULL, 
	description VARCHAR(600) NOT NULL, 
	image_url VARCHAR(2048), 
	price_cents INTEGER NOT NULL, 
	available BOOLEAN NOT NULL, 
	PRIMARY KEY (id), 
	CHECK (price_cents BETWEEN 1 AND 1000000), 
	FOREIGN KEY(category_id) REFERENCES categories (id)
);

CREATE INDEX ix_menu_category ON dishes (category_id, available);

CREATE TABLE orders (
	id SERIAL NOT NULL, 
	user_id INTEGER NOT NULL, 
	request_id VARCHAR(36) NOT NULL, 
	total_cents INTEGER NOT NULL, 
	status VARCHAR(12) NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (user_id, request_id), 
	CHECK (status IN ('placed','confirmed','cancelled')), 
	CHECK (total_cents > 0), 
	FOREIGN KEY(user_id) REFERENCES users (id)
);

CREATE INDEX ix_orders_user_id ON orders (user_id);

CREATE TABLE order_items (
	id SERIAL NOT NULL, 
	order_id INTEGER NOT NULL, 
	dish_id INTEGER NOT NULL, 
	dish_name VARCHAR(80) NOT NULL, 
	unit_price_cents INTEGER NOT NULL, 
	quantity INTEGER NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (order_id, dish_id), 
	CHECK (quantity BETWEEN 1 AND 20), 
	CHECK (unit_price_cents > 0), 
	FOREIGN KEY(order_id) REFERENCES orders (id), 
	FOREIGN KEY(dish_id) REFERENCES dishes (id)
);

COMMIT;
