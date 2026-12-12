import bus, { FIRST_USER_HOME, LAST_USER_LEAVES, STAY_START, STAY_END } from '../bus';
import { Sequelize, DataTypes, Model, InferAttributes, InferCreationAttributes, Op, CreationOptional, HasOneGetAssociationMixin, NonAttribute } from 'sequelize';
import { User } from './user';

export class Stay extends Model<InferAttributes<Stay>, InferCreationAttributes<Stay>> {
  declare public id: CreationOptional<number>;
  declare public eta: CreationOptional<Date | null>;
  declare public arrival: CreationOptional<Date | null>;
  declare public arrivalTrigger: CreationOptional<string | null>;
  declare public departure: CreationOptional<Date | null>;
  declare public userId: CreationOptional<number | null>;
  declare public createdAt: CreationOptional<Date>;
  declare public updatedAt: CreationOptional<Date>;

  declare getUser: HasOneGetAssociationMixin<User>;
  declare user?: NonAttribute<User | null>;

  static async findUpcomingStays(userIds: number[]): Promise<Stay[]> {
    const stays = await Promise.all(userIds.map(userId => this.findOne({
      where: {
        arrival: null,
        userId
      }
    })));

    return stays.filter(stay => !!stay);
  }

  static findNextUpcomingEta(): Promise<Stay & { eta: Date } | null> {
    const upcomingEta = this.findOne({
      where: {
        eta: {
          [Op.gt]: Date.now()
        },

        arrival: null
      },

      order: [
        'eta'
      ]
    });

    return upcomingEta as Promise<Stay & { eta: Date } | null>;
  }

  static async findCurrentOrLastStays(userIds: number[]): Promise<Stay[]> {
    const stays = await Promise.all(userIds.map((userId) => this.findOne({
      where: {
        arrival: {
          [Op.not]: null
        },
        userId
      },

      order: [
        ['arrival', 'DESC']
      ]
    })));

    return stays.filter(stay => !!stay);
  }

  static findCurrentStay(userId: number) {
    return this.findOne({
      where: {
        departure: null,
        arrival: {
          [Op.not]: null
        },
        userId
      }
    });
  }

  static findCurrentStays() {
    return this.findAll({
      where: {
        departure: null,
        arrival: {
          [Op.not]: null
        }
      }
    });
  }

  static findUnclaimedEta(since: Date) {
    return this.findOne({
      where: {
        createdAt: {
          gt: since
        },
        eta: {
          gt: new Date()
        },
        userId: null
      },

      order: [
        ['createdAt', 'ASC']
      ]
    });
  }

  static async checkIfSomeoneHomeAt(date: Date) {
    return await this.findOne({
      where: {
        arrival: {
          [Op.lt]: date
        },

        [Op.or]: [{
          departure: {
            [Op.gt]: date
          }
        }, {
          departure: null
        }]
      }
    }) !== null;
  }
}

export default function (sequelize: Sequelize) {
  Stay.init({
    id: {
      type: DataTypes.NUMBER,
      allowNull: false,
      primaryKey: true,
      autoIncrement: true,
      unique: true
    },
    eta: {
      type: DataTypes.DATE(3),
      allowNull: true,
      defaultValue: null
    },
    arrival: {
      type: DataTypes.DATE(3),
      allowNull: true,
      defaultValue: null
    },
    arrivalTrigger: {
      type: DataTypes.STRING,
      allowNull: true,
      defaultValue: null
    },
    departure: {
      type: DataTypes.DATE(3),
      allowNull: true,
      defaultValue: null
    },
    createdAt: {
      type: DataTypes.DATE(3)
    },
    updatedAt: {
      type: DataTypes.DATE(3)
    },
    userId: {
      type: DataTypes.INTEGER,
      references: {
        model: 'user',
        key: 'id'
      },
      allowNull: true,
      defaultValue: null
    }
  }, {
    modelName: 'stay',
    sequelize
  });

  Stay.addHook('afterSave', async function (stay: Stay) {
    if (stay.changed('departure')) {
      bus.emit(STAY_END, stay);

      const currentlyAtHome = await Stay.findCurrentStays();

      if (!currentlyAtHome.length) {
        bus.emit(LAST_USER_LEAVES, stay);
      }
    } else if (stay.changed('arrival')) {
      bus.emit(STAY_START, stay);

      const currentlyAtHome = await Stay.findCurrentStays();

      if (currentlyAtHome.length === 1) {
        bus.emit(FIRST_USER_HOME, stay);
      }
    }
  });
}