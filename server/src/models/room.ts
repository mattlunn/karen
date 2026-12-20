import { Sequelize, DataTypes, Model, InferAttributes, InferCreationAttributes, CreationOptional } from 'sequelize';

export class Room extends Model<InferAttributes<Room>, InferCreationAttributes<Room>> {
  declare public id: CreationOptional<number>;
  declare public createdAt: CreationOptional<Date>;
  declare public updatedAt: CreationOptional<Date>;

  declare public name: string;
}

export default function (sequelize: Sequelize) {
  Room.init({
    id: {
      type: DataTypes.NUMBER,
      allowNull: false,
      primaryKey: true,
      autoIncrement: true,
      unique: true
    },
    createdAt: {
      type: DataTypes.DATE(3)
    },
    updatedAt: {
      type: DataTypes.DATE(3)
    },
    name: {
      type: DataTypes.STRING,
      unique: true
    }
  }, {
    modelName: 'room',
    sequelize
  });
}