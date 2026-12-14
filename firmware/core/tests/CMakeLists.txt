foreach(name protocol model behaviors app one_button dial idle settings)
  add_executable(test_${name} test_${name}.c)
  target_link_libraries(test_${name} PRIVATE gadget_core)
  target_include_directories(test_${name} PRIVATE
    ${CMAKE_CURRENT_SOURCE_DIR}/../../third_party/jsmn
    ${CMAKE_CURRENT_SOURCE_DIR}/../../boards
  )
  target_compile_options(test_${name} PRIVATE -Wall -Wextra)
endforeach()

add_test(NAME protocol COMMAND test_protocol ${CMAKE_CURRENT_SOURCE_DIR}/fixtures/frames.json)
add_test(NAME model COMMAND test_model)
add_test(NAME behaviors COMMAND test_behaviors)
add_test(NAME app COMMAND test_app)
add_test(NAME one_button COMMAND test_one_button)
add_test(NAME dial COMMAND test_dial)
add_test(NAME idle COMMAND test_idle)
add_test(NAME settings COMMAND test_settings)
