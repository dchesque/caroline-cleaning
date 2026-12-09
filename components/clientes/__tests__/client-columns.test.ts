import { editedClientColumns, type ClientFormFields } from '../client-columns'

// A lead from the chat as the form now loads it: only the name is filled (the phone is passed apart).
const lead: ClientFormFields = {
  nome: ' Maria Silva ',
  email: '',
  endereco_completo: '',
  cidade: '',
  estado: '',
  zip_code: '',
  tipo_residencia: '',
  bedrooms: '',
  bathrooms: '',
  square_feet: '',
  frequencia: 'biweekly', // what the frequency select shows when the customer has none
  diasServicos: [],
  acesso_tipo: '',
  acesso_codigo: '',
  acesso_instrucoes: '',
  tem_pets: false,
  pets_detalhes: '',
  notas_internas: '',
}

describe('editedClientColumns', () => {
  it('saving a lead after fixing the name invents nothing: empty fields are NULL and the service columns are not sent', () => {
    expect(editedClientColumns(lead, '5513897394', false)).toEqual({
      nome: 'Maria Silva',
      telefone: '5513897394',
      email: null,
      endereco_completo: null,
      cidade: null,
      estado: null,
      zip_code: null,
      tipo_residencia: null,
      bedrooms: null,
      bathrooms: null,
      square_feet: null,
      acesso_tipo: null,
      acesso_codigo: null,
      acesso_instrucoes: null,
      tem_pets: false,
      pets_detalhes: null,
      notas_internas: null,
    })
  })

  it('sends the service columns when the service section was used, from the first day chosen', () => {
    const columns = editedClientColumns(
      { ...lead, frequencia: 'weekly', diasServicos: [{ dia: 'wednesday', servico: 'deep' }, { dia: 'friday', servico: 'regular' }] },
      '5513897394',
      true,
    )
    expect(columns).toMatchObject({ frequencia: 'weekly', tipo_servico_padrao: 'deep', dia_preferido: 'wednesday' })
  })

  it('a one-time customer has no default service or weekday', () => {
    expect(editedClientColumns({ ...lead, frequencia: 'one_time' }, '5513897394', true)).toMatchObject({
      frequencia: 'one_time',
      tipo_servico_padrao: null,
      dia_preferido: null,
    })
  })

  it('keeps what was typed', () => {
    expect(editedClientColumns({ ...lead, estado: 'NJ', bedrooms: '4', bathrooms: '2.5', endereco_completo: ' 12 Main St ' }, '5513897394', false)).toMatchObject({
      estado: 'NJ',
      bedrooms: 4,
      bathrooms: 2.5,
      endereco_completo: '12 Main St',
    })
  })
})
